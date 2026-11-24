"use client";

import type { ChatMessage } from "@/entities/message";
import type { Participant } from "@/entities/user";
import { useSilentSend } from "@/features/silent-send/@x/chat-stream";
import { updateAppBadge } from "@/shared/badge";
import {
  READ_CURSOR_THROTTLE,
  TYPING_TIMEOUT,
  unreadCountMessageSchema,
  type LlmSseEvent,
  type MessageArrival,
  type ReadCursorEvent,
} from "@/shared/config";
import {
  compareId,
  isDormant as isAppDormant,
  maxId,
  safelyGetAsync,
  type MediaId,
  type MessageId,
  type Nullable,
  type Optional,
  type UserId,
} from "@/shared/lib";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type PropsWithChildren,
} from "react";
import { fetchChatContext } from "../api/fetch-chat-context";
import { fetchUnreadCount } from "../api/fetch-unread-count";
import { postRead } from "../api/post-read";
import { DormantOverlay } from "../ui/dormant-overlay";
import { rememberInlineEmoticons } from "./inline-emoticons";
import { useAppRefresh } from "./use-app-refresh";
import { type ChatEventSourceHandlers, type MessageEventData } from "./use-chat-event-source";
import { useDormancy } from "./use-dormancy";

export type ChatStreamListener = {
  onMessage?: (message: ChatMessage, arrival: MessageArrival) => void;
  onResume?: () => void;
  /** REQUIREMENTS.md § 8.13. A row already on screen, changed — corrected, or withdrawn and now a tombstone. */
  onChange?: (message: ChatMessage) => void;
  /** An AI answer's queue/stream update, or a mid-stream snapshot. */
  onLlm?: (event: LlmSseEvent) => void;
};

export type ChatStreamValue = {
  participants: Participant[];
  /**
   * REQUIREMENTS.md § 12.2. The wallpaper behind the conversation, shared by both
   * participants.
   *
   * WARN: Held here rather than passed down from the chat screen's server render,
   * because either participant can change it and the other one must see it without
   * navigating. It rides the same `user_changed` refetch the participant set does, so
   * the resume catch-up covers the change that landed while the tab was backgrounded
   * (§ 8.4.) for free.
   */
  chatBackgroundMediaId: Nullable<MediaId>;
  /**
   * REQUIREMENTS.md § 12.2. The wallpaper's stored hash, whose DC term is the photo's
   * average colour — what the chat route's chrome is tinted with (`toChromeTint`).
   *
   * WARN: It rides beside the id rather than being derived from it, because the only
   * other way to the average is downloading the photo and reading a canvas — which is
   * what this replaced (§ 9.'s media route answers a 302 into R2, so that read was
   * subject to a CORS check and landed only after the full-size decode).
   */
  chatBackgroundBlurhash: Nullable<string>;
  /**
   * REQUIREMENTS.md § 8.15. The standing instruction either participant may set for
   * every question 쨈미니 answers in the room, or `null` when none is set.
   *
   * WARN: Held here rather than passed down from a server render, for the same
   * reason `chatBackgroundMediaId` is — either participant can change it, and the
   * other must see it without navigating. It rides the same `user_changed` refetch.
   */
  llmSystemPrompt: Nullable<string>;
  unreadCount: number;
  /**
   * AGENTS.md § 4.1. Bumped by the desktop rail's 첨부 button; `ChatRoom` opens
   * `MediaPickerSheet` on a change, since the rail sits outside the room and has
   * no state of its own to open it with.
   */
  /** A pending 첨부 from the rail — the room opens its picker and clears it. */
  attachRequest: number;
  /** Everyone but me who is composing right now. REQUIREMENTS.md § 8.12. */
  typingUserIds: UserId[];
  /** REQUIREMENTS.md § 8.4.1. The app is asleep and every request to our API is refused. */
  isDormant: boolean;
  /**
   * REQUIREMENTS.md § 12.2. Declared by whoever just wrote the wallpaper, with the id
   * the server answered.
   *
   * WARN: Not a convenience over the `user_changed` refetch — it is the only update
   * path the screens that write this have. § 8.4.2. mounts `ChatStreamConnection` in
   * 채팅 alone, so 설정 and 보관함 hold **no socket at all** and the event never
   * arrives there; the 채팅방 배경 row lives on the first of those and 배경으로 설정
   * is reached from the second. Left to the stream, the row's own thumbnail kept
   * showing the photo it replaced until the next full load.
   *
   * WARN: It **clears** the hash above, since a writer names an id and knows nothing
   * of the hash. Kept, that is the previous wallpaper's colour on the chrome of the
   * room the new one is behind; cleared, the chrome falls back to `chat-canvas` until
   * the write's own `user_changed` — or the room's `onopen` catch-up (§ 8.4.) —
   * refetches the payload it belongs to.
   */
  setChatBackgroundMediaId: (mediaId: Nullable<MediaId>) => void;
  /** REQUIREMENTS.md § 8.15. Declared by whoever just wrote the prompt, with the value the server echoed back. */
  setLlmSystemPrompt: (prompt: Nullable<string>) => void;
  requestAttach: () => void;
  clearAttachRequest: () => void;
  subscribe: (listener: ChatStreamListener) => () => void;
  /** Declared by whichever screen is showing the conversation — it suppresses the badge and drives the read cursor. */
  setIsReading: (isReading: boolean) => void;
  /** REQUIREMENTS.md § 8.8. Declared by the room while § 7.10.'s viewer covers it: the cursor stops and the badge counts, as if the conversation were not on screen. */
  setIsViewingMedia: (isViewingMedia: boolean) => void;
  /**
   * REQUIREMENTS.md § 8.8. Raises the seen watermark — the newest message the
   * screen has actually rendered — to `messageId`. A max, never a replace: an
   * out-of-order call can never lower it. Schedules the reconciliation loop's
   * next post; does not post itself.
   */
  noteSeen: (messageId: MessageId) => void;
  /**
   * REQUIREMENTS.md § 8.1., § 8.8. Cancels the loop's pending trailing timer and
   * posts the seen watermark now, past the throttle — every edge that bounds a
   * reading session: entering, leaving, the § 7.10. viewer closing, resume,
   * backgrounding, and the § 6.7. pill's deliberate jump to the newest message.
   */
  flushSeen: () => void;
};

export type ChatStreamProviderProps = PropsWithChildren<{
  currentUserId: UserId;
  initialParticipants: Participant[];
  /** REQUIREMENTS.md § 12.2. Seeded by the shell's render, so the room paints its wallpaper before any request is made. */
  initialChatBackgroundMediaId: Nullable<MediaId>;
  /** REQUIREMENTS.md § 12.2. Seeded with it, so the chrome is tinted on the chat route's first paint rather than a request later. */
  initialChatBackgroundBlurhash: Nullable<string>;
  /** REQUIREMENTS.md § 8.15. Seeded by the shell's render, so the 지침 sheet opens with the current prompt rather than an empty field. */
  initialLlmSystemPrompt: Nullable<string>;
  initialUnreadCount: number;
}>;

const ChatStreamContext = createContext<Nullable<ChatStreamValue>>(null);

/**
 * REQUIREMENTS.md § 8.4. The provider's own handlers, handed to whichever screen
 * is holding the socket open.
 *
 * WARN: A context of its own, not a field on `ChatStreamValue`. It is stable for
 * the life of the provider, so putting it on the value every screen reads would
 * re-render all of them whenever the participant set or the unread count moved.
 */
const ChatStreamHandlersContext = createContext<Nullable<ChatEventSourceHandlers>>(null);

// INFO: One retry is enough to close the resume race below; a second would only chase a message the next resume corrects anyway.
const UNREAD_SYNC_PASSES = 2;

/**
 * Holds the conversation's shared state — the participant set, the unread count,
 * who is typing (REQUIREMENTS.md § 8.4.).
 *
 * WARN: It does **not** hold the socket. The state lives in the shell because
 * `participants` is read from the calendar and the profile screen, and the badge
 * is drawn by the tab bar; the `EventSource` lives in the chat screen, mounted by
 * `ChatStreamConnection` (§ 8.4.2.). Moving this provider down with it would
 * strand every one of those consumers.
 */
export function ChatStreamProvider({
  currentUserId,
  initialParticipants,
  initialChatBackgroundMediaId,
  initialChatBackgroundBlurhash,
  initialLlmSystemPrompt,
  initialUnreadCount,
  children,
}: ChatStreamProviderProps) {
  const [participants, setParticipants] = useState(initialParticipants);
  // INFO: REQUIREMENTS.md § 12.2. One value, because the id and the hash describe the same photo and every writer of either has both or neither.
  const [chatBackground, setChatBackground] = useState({
    mediaId: initialChatBackgroundMediaId,
    blurhash: initialChatBackgroundBlurhash,
  });
  const [llmSystemPrompt, setLlmSystemPrompt] = useState(initialLlmSystemPrompt);
  const [unreadCount, setUnreadCount] = useState(initialUnreadCount);
  const [attachRequest, setAttachRequest] = useState(0);
  const requestAttach = useCallback(() => setAttachRequest((count) => count + 1), []);
  const clearAttachRequest = useCallback(() => setAttachRequest(0), []);
  // INFO: REQUIREMENTS.md § 8.12. When each signal stops counting, by this device's clock. Nothing seeds it — 입력 중 is never replayed, so a fresh mount knows nothing until a live event arrives.
  const [typingUserIds, setTypingUserIds] = useState<UserId[]>([]);
  const typingExpiry = useRef(new Map<UserId, number>());
  const typingSweep = useRef<Optional<ReturnType<typeof setTimeout>>>(undefined);
  const listeners = useRef(new Set<ChatStreamListener>());
  const isReadingRef = useRef(false);
  // INFO: REQUIREMENTS.md § 16.1. 나에게만 보내기 — read through a ref, not the hook's own reactive value, for the reason `isReadingRef` is one: the reconciliation loop below is closed over once by every `useCallback([])`, so a plain destructure would freeze whatever mode was current at that first render.
  const notifyMode = useSilentSend().mode;
  const notifyModeRef = useRef(notifyMode);
  // INFO: REQUIREMENTS.md § 8.8. The watermark pair the reconciliation loop reconciles: `seenWatermarkRef` is what the screen has actually rendered, `ackedWatermarkRef` is what the server has confirmed with a 2xx.
  const seenWatermarkRef = useRef<Nullable<MessageId>>(null);
  const ackedWatermarkRef = useRef<Nullable<MessageId>>(null);
  const lastReadPostAt = useRef(0);
  const readPostTimer = useRef<Optional<ReturnType<typeof setTimeout>>>(undefined);
  const isReadPostInFlight = useRef(false);
  const isReadFlushPending = useRef(false);
  const hasMessageDuringSync = useRef(false);
  // INFO: REQUIREMENTS.md § 8.4.1. The conversation being on screen is what makes the app sleepable, so this is `isReadingRef`'s reactive half rather than a second signal.
  const [isRoomOnScreen, setIsRoomOnScreen] = useState(false);
  // WARN: REQUIREMENTS.md § 8.4.1. First, and deliberately. Effects run in declaration order, so this is what registers the departure listener that shuts the request gate ahead of the read-cursor flush below.
  const { isDormant, isDormantVisible, wake } = useDormancy(isRoomOnScreen);
  // INFO: REQUIREMENTS.md § 15.1. Lives beside the stream because that is what carries the signal, not because refreshing is a chat concern.
  const handleBuild = useAppRefresh();

  // WARN: The one value in here that has to be referentially stable — `useChatStreamListener` keys its subscription effect on it.
  const subscribe = useCallback((listener: ChatStreamListener) => {
    listeners.current.add(listener);

    return () => {
      listeners.current.delete(listener);
    };
  }, []);

  // WARN: @see ChatStreamValue.setChatBackgroundMediaId — the hash is dropped rather than carried over, because it belongs to the photo being replaced.
  const setChatBackgroundMediaId = useCallback((mediaId: Nullable<MediaId>) => {
    setChatBackground({ mediaId, blurhash: null });
  }, []);

  // INFO: REQUIREMENTS.md § 8.8. A ref for `notifyModeRef`'s reason — the reconciliation loop is closed over once by the `useCallback([])`s below.
  const isViewingMediaRef = useRef(false);

  // INFO: REQUIREMENTS.md § 8.8. Raises the watermark and lets `runReadReconciliation` decide whether that is worth a post yet.
  const noteSeen = useCallback((messageId: MessageId) => {
    seenWatermarkRef.current = mergeReadCursor(seenWatermarkRef.current, messageId);
    runReadReconciliation(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- The loop reads refs only; the timer closure inside it is what the analyzer cannot prove stable.
  }, []);

  // INFO: REQUIREMENTS.md § 8.8. Every edge that bounds a reading session.
  const flushSeen = useCallback(() => {
    clearTimeout(readPostTimer.current);
    readPostTimer.current = undefined;
    runReadReconciliation(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- The loop reads refs only; the timer closure inside it is what the analyzer cannot prove stable.
  }, []);

  const setIsReading = useCallback(
    (isReading: boolean) => {
      isReadingRef.current = isReading;
      setIsRoomOnScreen(isReading);

      if (isReading) {
        setUnreadCount(0);
      }

      // INFO: REQUIREMENTS.md § 8.8. Both edges are forced — entering the conversation is a read event too, and leaving is the departure the loop's own trailing timer might not survive to fire.
      flushSeen();
    },
    [flushSeen],
  );

  /**
   * REQUIREMENTS.md § 8.8. The viewer is a departure the room does not unmount for, so
   * the closing edge is forced exactly as entering the conversation is.
   *
   * WARN: Guarded on `isReadingRef`, so a room left with the viewer still up sends nothing — its cleanup runs first and the reader never came back to the conversation.
   */
  const setIsViewingMedia = useCallback(
    (isViewingMedia: boolean) => {
      // WARN: The room's effect re-declares the state it is already in on every change, and a forced post is past the throttle — so an unchanged edge has to leave here before it writes.
      if (isViewingMediaRef.current === isViewingMedia) {
        return;
      }

      isViewingMediaRef.current = isViewingMedia;

      if (!isViewingMedia && isReadingRef.current) {
        setUnreadCount(0);
        flushSeen();
      }
    },
    [flushSeen],
  );

  // WARN: Lazy initial state rather than a ref — the identity has to be stable *and* readable during render, and a ref read here is what React Compiler rejects. A fresh object would re-render the connection on every message that lands.
  const [handlers] = useState<ChatEventSourceHandlers>(() => ({
    onMessage: (data, arrival) => handleMessage(data, arrival),
    onUserChanged: () => void refreshChatContext(),
    onResume: () => handleResume(),
    onTyping: (userId, isTyping) => handleTyping(userId, isTyping),
    onReadCursor: (event) => handleReadCursor(event),
    onChange: (data) => handleChange(data),
    onBuild: (id) => handleBuild(id),
    onLlm: (event) => listeners.current.forEach((listener) => listener.onLlm?.(event)),
  }));

  // INFO: The provider outlives every screen, so this only ever runs on a full teardown — but a timer left armed past it would call `setTypingUserIds` on an unmounted tree.
  useEffect(() => () => clearTimeout(typingSweep.current), []);

  useEffect(() => {
    const wasOnlyMe = notifyModeRef.current === "onlyMe";

    notifyModeRef.current = notifyMode;

    // INFO: REQUIREMENTS.md § 8.8., § 16.1. Turning 나에게만 보내기 off unblocks whatever the loop was withholding while it was on.
    if (wasOnlyMe && notifyMode !== "onlyMe") {
      runReadReconciliation(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- The loop reads refs only; the timer closure inside it is what the analyzer cannot prove stable.
  }, [notifyMode]);

  useEffect(() => {
    updateAppBadge(unreadCount);
  }, [unreadCount]);

  /**
   * REQUIREMENTS.md § 8.4.2. The badge on the three tabs that hold no stream.
   *
   * WARN: The server's own count, so it replaces rather than increments — a client
   * that has been off 채팅 has missed every arrival and has nothing to add to.
   */
  useEffect(() => {
    const worker = navigator.serviceWorker;

    worker?.addEventListener("message", handleWorkerMessage);

    return () => worker?.removeEventListener("message", handleWorkerMessage);

    function handleWorkerMessage(event: MessageEvent<unknown>) {
      const message = unreadCountMessageSchema.safeParse(event.data);

      // WARN: § 8.4.1. Dormant beats reading. The gate exists because a reader's cursor is about to clear the count anyway — but a sleeping room delivers nothing, so the reader is not reading and the count is real. The module flag, since no render observes it.
      if (message.success && (!isReadingNow() || isAppDormant())) {
        setUnreadCount(message.data.unreadCount);
      }
    }
  }, []);

  // INFO: REQUIREMENTS.md § 8.8. Backgrounding is not an unmount, so without this the exit flush never runs on the one path that matters most — the app going away with the last message read.
  useEffect(() => {
    document.addEventListener("visibilitychange", flushWhenHidden);
    window.addEventListener("pagehide", flushReadCursor);

    return () => {
      document.removeEventListener("visibilitychange", flushWhenHidden);
      window.removeEventListener("pagehide", flushReadCursor);
    };

    function flushWhenHidden() {
      if (document.visibilityState === "hidden") {
        flushReadCursor();

        return;
      }

      // WARN: REQUIREMENTS.md § 8.4.2. The badge's only other mover is the § 16.1. push, and that has three states where it never arrives — denied, unsupported, and in flight. Without this a client in one of them shows the count it was rendered with until it next walks into 채팅.
      // INFO: § 8.4.1. Dormant beats reading here for the same reason it does in the worker message above — no stream is delivering anything.
      if (!isReadingNow() || isAppDormant()) {
        void syncUnreadCount();
      }
    }

    function flushReadCursor() {
      if (isReadingNow()) {
        flushSeen();
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `flushSeen` is a `useCallback([])`, stable for the provider's life.
  }, []);

  return (
    <ChatStreamContext.Provider
      value={{
        participants,
        chatBackgroundMediaId: chatBackground.mediaId,
        chatBackgroundBlurhash: chatBackground.blurhash,
        setChatBackgroundMediaId,
        llmSystemPrompt,
        setLlmSystemPrompt,
        unreadCount,
        attachRequest,
        requestAttach,
        clearAttachRequest,
        typingUserIds,
        isDormant,
        subscribe,
        setIsReading,
        setIsViewingMedia,
        noteSeen,
        flushSeen,
      }}
    >
      <ChatStreamHandlersContext.Provider value={handlers}>
        {children}
        {/* WARN: REQUIREMENTS.md § 8.4.1. The visible half, never `isDormant` — a departure sleeps silently, and an overlay raised on the way out is the one the app-switcher snapshot brings back. */}
        {!!isDormantVisible && <DormantOverlay onWake={wake} />}
      </ChatStreamHandlersContext.Provider>
    </ChatStreamContext.Provider>
  );

  /**
   * REQUIREMENTS.md § 8.12. The signal renews rather than toggles — every arrival
   * pushes this sender's deadline out, and nothing but the deadline takes it back
   * down.
   */
  function handleTyping(userId: UserId, isTyping: boolean) {
    // INFO: The channel is a conversation-wide broadcast, exactly like `user_changed`, so my own ping and my other device's both come back to me here.
    if (userId === currentUserId) {
      return;
    }

    if (!isTyping) {
      // WARN: § 8.12. The stop only ever brings the deadline *forward*. A stop that raced ahead of a ping still in flight would otherwise be undone by it, and the indicator would sit there for the full timeout after the message had already landed — dropping the entry is what makes that race cost nothing.
      typingExpiry.current.delete(userId);
      sweepTyping();

      return;
    }

    // WARN: Stamped on arrival with this device's clock. The publisher deliberately sends no deadline of its own (§ 8.12.) — two devices a few seconds apart would otherwise hold the indicator up well past the typing that raised it.
    typingExpiry.current.set(userId, Date.now() + TYPING_TIMEOUT);
    sweepTyping();
  }

  /**
   * WARN: Expiry is the only thing that clears 입력 중. There is no stop event to
   * wait for — a sender who backgrounds, loses signal or is killed sends nothing
   * at all, and a design that waited would leave the indicator up forever.
   */
  function sweepTyping() {
    const now = Date.now();
    const expiry = typingExpiry.current;
    let nextExpiresAt = Infinity;

    expiry.forEach((expiresAt, userId) => {
      if (expiresAt <= now) {
        expiry.delete(userId);

        return;
      }

      nextExpiresAt = Math.min(nextExpiresAt, expiresAt);
    });

    // WARN: Read out of the Map here, never inside the updater. An updater runs when React drains the queue, by which time an arrival or a resume sweep may have mutated the Map behind it — so it would commit a set the timer armed below does not match, and StrictMode would run it twice against different contents.
    const next = [...expiry.keys()];

    // INFO: The previous array is kept when the membership is unchanged, so a renewal every `TYPING_PING_INTERVAL` re-renders nothing.
    setTypingUserIds((previous) => (haveSameMembers(previous, next) ? previous : next));

    clearTimeout(typingSweep.current);
    typingSweep.current =
      nextExpiresAt === Infinity ? undefined : setTimeout(sweepTyping, nextExpiresAt - now);
  }

  function handleMessage({ message, emoticons }: MessageEventData, arrival: MessageArrival) {
    // WARN: REQUIREMENTS.md § 13. Before the listeners, never after. A row reaches the window in the same tick this runs, and a bubble drawn against a map that has not taken its emoticons yet reserves the wrong height — which § 8.3. then corrects under the reader.
    rememberInlineEmoticons(emoticons);
    listeners.current.forEach((listener) => listener.onMessage?.(message, arrival));

    // INFO: REQUIREMENTS.md § 8.5. The stream echoes my own message back to me; alerting myself to it is not a notification.
    if (message.senderId === currentUserId) {
      return;
    }

    // INFO: Set on every delivery; `syncUnreadCount` clears it before each pass and only reads it while one is in flight.
    hasMessageDuringSync.current = true;

    // WARN: REQUIREMENTS.md § 8.8. Arrival is no longer a read by itself — a message that lands while the room is open but scrolled away from the live edge stays unread until the row it renders actually crosses the scroller's viewport (`noteSeen`). The badge still holds at 0 while the room is on screen; a resume's `syncUnreadCount` is authoritative for what is really unread.
    if (isReadingNow()) {
      return;
    }

    setUnreadCount((previous) => previous + 1);
  }

  /**
   * REQUIREMENTS.md § 8.13. A row already delivered, changed. It moves no count and
   * raises no notification of its own — the reader has been told about this message
   * once already.
   *
   * WARN: A **deletion** is the one exception, and the badge is resynced rather
   * than decremented. `countUnreadMessages` excludes deleted rows, so a delete of
   * something this client counted leaves the number one high — and nothing here can
   * tell whether the withdrawn row was one of the unread ones, which is exactly what
   * `syncUnreadCount` replaces wholesale.
   */
  function handleChange({ message, emoticons }: MessageEventData) {
    // WARN: § 13. Before the listeners, for `handleMessage`'s reason — a correction can put an emoticon into a row that had none.
    rememberInlineEmoticons(emoticons);
    listeners.current.forEach((listener) => listener.onChange?.(message));

    // INFO: A reader's cursor is about to clear the count anyway, and § 8.8.'s write is what moves it.
    if (message.isDeleted && !isReadingNow()) {
      void syncUnreadCount();
    }
  }

  function handleResume() {
    listeners.current.forEach((listener) => listener.onResume?.());

    // WARN: REQUIREMENTS.md § 8.12. A frozen page runs no timers, so the sweep above did not fire while the app was away and every deadline it was holding is now long past. Re-evaluated here rather than trusted, for the same reason § 8.4. re-checks the socket instead of assuming it survived.
    sweepTyping();

    if (isReadingNow()) {
      setUnreadCount(0);
      // WARN: The badge is written here rather than left to the effect above — the count is already `0`, so React bails out and the effect never runs to clear a badge `sw.js` raised while the page was frozen.
      updateAppBadge(0);
      flushSeen();

      return;
    }

    void syncUnreadCount();
  }

  /**
   * REQUIREMENTS.md § 8.8. Another participant's read cursor, merged rather than
   * replaced — `read_cursor` and this refetch can each arrive out of order, and
   * `maxId` is what keeps either from walking the other one backwards.
   */
  function handleReadCursor(event: ReadCursorEvent) {
    setParticipants((previous) => {
      const index = previous.findIndex((participant) => participant.id === event.userId);

      if (index === -1) {
        return previous;
      }

      const merged = mergeReadCursor(previous[index].lastReadMessageId, event.lastReadMessageId);

      if (merged === previous[index].lastReadMessageId) {
        return previous;
      }

      const next = [...previous];

      next[index] = { ...previous[index], lastReadMessageId: merged };

      return next;
    });
  }

  async function refreshChatContext() {
    // INFO: A failed refresh keeps the names already on screen; the next event or resume retries, and the payload is idempotent.
    const next = await safelyGetAsync(fetchChatContext);

    if (next) {
      // WARN: REQUIREMENTS.md § 8.8. Merged with `maxId` per participant, for `handleReadCursor`'s reason — an out-of-order refetch answering behind a `read_cursor` event already applied must not walk that participant's cursor back.
      setParticipants((previous) =>
        next.participants.map((participant) => {
          const stored = previous.find((entry) => entry.id === participant.id);

          return stored
            ? {
                ...participant,
                lastReadMessageId: mergeReadCursor(
                  stored.lastReadMessageId,
                  participant.lastReadMessageId,
                ),
              }
            : participant;
        }),
      );
      // INFO: REQUIREMENTS.md § 12.2. Set unconditionally, `null` included — this is how 기본 배경으로 reaches the other participant.
      // WARN: The state setter, never `setChatBackgroundMediaId` above — that one deliberately drops the hash, and this payload is the one place the real hash arrives.
      setChatBackground({
        mediaId: next.chatBackgroundMediaId,
        blurhash: next.chatBackgroundBlurhash,
      });
      setLlmSystemPrompt(next.llmSystemPrompt);
    }
  }

  // WARN: The running total this provider keeps is optimistic and blind to whatever landed while the stream was closed, so a resume replaces it with the server's rather than adding to it.
  async function syncUnreadCount() {
    // WARN: A message committed between the count query and the stream opening is counted by neither, and one delivered just after the socket opens is counted twice, so a delivery during the query buys one more pass — by then it is committed and the server's number is exact.
    for (let pass = 0; pass < UNREAD_SYNC_PASSES; pass += 1) {
      hasMessageDuringSync.current = false;

      const count = await safelyGetAsync(fetchUnreadCount);

      if (count === undefined) {
        return;
      }

      setUnreadCount(count);

      if (!hasMessageDuringSync.current) {
        return;
      }
    }
  }

  /** REQUIREMENTS.md § 8.8. On screen *and* being read — § 7.10.'s viewer covers the conversation, so the badge counts under it. */
  function isReadingNow(): boolean {
    return isReadingRef.current && !isViewingMediaRef.current;
  }

  /**
   * REQUIREMENTS.md § 8.8., § 16.1. Read means the row intersected the scroller's
   * viewport while the document was visible and no viewer covered it — the read
   * cursor must leave no trace on the other participant's device for as long as
   * 나에게만 보내기 is on, so every post is withheld here rather than just the
   * throttled ones.
   */
  function isReadBlocked(): boolean {
    return notifyModeRef.current === "onlyMe" || isViewingMediaRef.current;
  }

  function isSeenAheadOfAcked(): boolean {
    return (
      seenWatermarkRef.current !== null &&
      (ackedWatermarkRef.current === null ||
        compareId(seenWatermarkRef.current, ackedWatermarkRef.current) > 0)
    );
  }

  /**
   * REQUIREMENTS.md § 8.8. The reconciliation loop: a leading post if none was
   * sent within `READ_CURSOR_THROTTLE`, otherwise a single trailing timer that
   * fires at the end of the window — never more than one in flight and one
   * pending. `force` (every session-bounding edge) skips straight past the
   * throttle, and coalesces onto a post already in flight rather than racing it.
   */
  function runReadReconciliation(force: boolean) {
    if (isReadBlocked() || !isSeenAheadOfAcked()) {
      return;
    }

    if (isReadPostInFlight.current) {
      if (force) {
        isReadFlushPending.current = true;
      }

      return;
    }

    if (!force) {
      const elapsed = Date.now() - lastReadPostAt.current;

      if (elapsed < READ_CURSOR_THROTTLE) {
        scheduleTrailingPost(READ_CURSOR_THROTTLE - elapsed);

        return;
      }
    }

    clearTimeout(readPostTimer.current);
    readPostTimer.current = undefined;

    void postSeenWatermark();
  }

  function scheduleTrailingPost(delay: number) {
    if (readPostTimer.current !== undefined) {
      return;
    }

    readPostTimer.current = setTimeout(() => {
      readPostTimer.current = undefined;
      runReadReconciliation(false);
    }, delay);
  }

  async function postSeenWatermark() {
    const target = seenWatermarkRef.current;

    if (target === null) {
      return;
    }

    isReadPostInFlight.current = true;
    lastReadPostAt.current = Date.now();

    // WARN: `safelyGetAsync`, not `safelyRunAsync` — the latter resolves `undefined` either way, and a post judged failed every time re-sends the same cursor once per window forever.
    const posted = await safelyGetAsync(async () => {
      await postRead(target);

      return true;
    });

    isReadPostInFlight.current = false;

    if (posted) {
      ackedWatermarkRef.current = mergeReadCursor(ackedWatermarkRef.current, target);
    }

    // WARN: REQUIREMENTS.md § 8.8. Retried on failure, past the same window this sets whether the post succeeded or not — and forced rather than throttled again if a flush arrived while this one was in flight.
    const wantsFlush = isReadFlushPending.current;

    isReadFlushPending.current = false;

    if (isSeenAheadOfAcked()) {
      runReadReconciliation(wantsFlush);
    }
  }
}

// WARN: REQUIREMENTS.md § 8.8. `maxId`, never a raw replace — `handleReadCursor` and `refreshChatContext` can each see a cursor out of the order it moved in, and only the higher value may ever win.
function mergeReadCursor(
  current: Nullable<MessageId>,
  incoming: Nullable<MessageId>,
): Nullable<MessageId> {
  if (current === null) {
    return incoming;
  }

  if (incoming === null) {
    return current;
  }

  return maxId(current, incoming);
}

// WARN: Compared as sets, not position by position. `Map` keys come back in insertion order, so a typist whose signal lapses and resumes is re-inserted at the tail — same members, different order, and an index-wise check would call that a change and re-render every consumer for nothing.
function haveSameMembers(previous: string[], next: string[]): boolean {
  const seen = new Set(previous);

  return previous.length === next.length && next.every((id) => seen.has(id));
}

export function useChatStream(): ChatStreamValue {
  const value = useContext(ChatStreamContext);

  if (!value) {
    throw new Error("useChatStream must be used inside ChatStreamProvider");
  }

  return value;
}

/**
 * REQUIREMENTS.md § 8.4.2. The provider's handlers, for the one screen that holds
 * the socket. Nothing else has any business calling this.
 */
export function useChatStreamHandlers(): ChatEventSourceHandlers {
  const handlers = useContext(ChatStreamHandlersContext);

  if (!handlers) {
    throw new Error("useChatStreamHandlers must be used inside ChatStreamProvider");
  }

  return handlers;
}

/**
 * Subscribes to the shell's stream for as long as the caller is mounted. The
 * handlers are read through a ref, so a screen may hand over fresh closures on
 * every render without churning the subscription.
 */
export function useChatStreamListener(listener: ChatStreamListener) {
  const { subscribe } = useChatStream();
  const current = useRef(listener);

  useEffect(() => {
    current.current = listener;
  });

  // WARN: Every field of `ChatStreamListener` has to be forwarded by hand here. Spreading the ref would capture the mount-time closures, which is what the ref exists to avoid — so a handler added to the type and not to this object type-checks and silently never fires.
  useEffect(
    () =>
      subscribe({
        onMessage: (message, arrival) => current.current.onMessage?.(message, arrival),
        onResume: () => current.current.onResume?.(),
        onChange: (message) => current.current.onChange?.(message),
        onLlm: (event) => current.current.onLlm?.(event),
      }),
    [subscribe],
  );
}
