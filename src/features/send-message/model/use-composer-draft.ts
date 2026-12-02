"use client";

import {
  countObjectPlaceholders,
  MAX_EMOTICON_ID_LOOKUP,
  MAX_MESSAGE_LENGTH,
} from "@/shared/config";
import {
  isSnowflake,
  safelyRun,
  type EmoticonItemId,
  type EmoticonPackId,
  type Nullable,
  type UserId,
} from "@/shared/lib";
import { useCallback, useEffect, useMemo, useRef, useSyncExternalStore } from "react";
import { useStorageState } from "synced-storage/react";

const DRAFT_STORAGE_KEY_PREFIX = "jandh:draft:chat";

/** An emoticon the draft can hold inside its text — REQUIREMENTS.md § 6.'s `OBJECT_PLACEHOLDER`, with what it takes to draw one. */
export type ComposerEmoticon = {
  packId: EmoticonPackId;
  /** REQUIREMENTS.md § 13.4. `updated_at` in milliseconds, which is what an edited item's asset URL is told apart by. */
  version: number;
  /** The asset's own pixels; the box is one line tall and takes only their ratio. */
  width: number;
  height: number;
  hasAudio: boolean;
  name?: Nullable<string>;
  id: EmoticonItemId;
};

// WARN: The key is the draft's own, never the item id — the same emoticon twice is two placeholders, and a deletion has to say which of them went.
export type StagedEmoticon = ComposerEmoticon & { key: string };

// INFO: One state and not two. The text and the emoticons standing in it are read as a pair (`isMessageContentPaired`), so nothing may re-render holding one of them from before an edit.
export type ComposerDraft = {
  text: string;
  emoticons: StagedEmoticon[];
};

const NO_EMOTICONS: StagedEmoticon[] = [];

export const EMPTY_COMPOSER_DRAFT: ComposerDraft = {
  text: "",
  emoticons: NO_EMOTICONS,
};

const subscribeHydration = () => () => {};
const getClientHydrated = () => true;
const getServerHydrated = () => false;

/**
 * REQUIREMENTS.md § 8.1. Persists the chat composer's composing draft in `localStorage`
 * through `synced-storage`, scoped per signed-in user so two accounts on one browser never
 * see each other's unsent text.
 *
 * INFO: `localStorage` is fine here — § 5.2. bans it for auth state only, and `synced-storage`
 * keeps open tabs in sync on edits and sends.
 */
export function useComposerDraft(currentUserId: UserId) {
  const [storedDraft, setStoredDraft] = useStorageState<ComposerDraft>(
    `${DRAFT_STORAGE_KEY_PREFIX}:${currentUserId}`,
    EMPTY_COMPOSER_DRAFT,
    { strategy: "localStorage" },
  );
  // INFO: False on SSR and true on the first client snapshot, so `MessageComposer` can distinguish a restored draft from typing and keep DESIGN.md § 6.6.'s AI toggle quiet on reload.
  const isHydrated = useSyncExternalStore(subscribeHydration, getClientHydrated, getServerHydrated);
  const draft = useMemo(() => toValidDraft(storedDraft), [storedDraft]);
  const draftRef = useRef(draft);

  useEffect(() => {
    draftRef.current = draft;
  }, [draft]);

  const setDraft = useCallback(
    (action: ComposerDraft | ((current: ComposerDraft) => ComposerDraft)) => {
      safelyRun(() =>
        setStoredDraft((previous) => {
          const current = toValidDraft(previous);
          const next = typeof action === "function" ? action(current) : action;

          return isEmptyDraft(next) ? EMPTY_COMPOSER_DRAFT : normalizeDraft(next);
        }),
      );
    },
    [setStoredDraft],
  );

  // INFO: Skips the storage write and `StorageEvent` when already empty, so media-only or emoticon-only sends touch nothing.
  const clearDraft = useCallback(() => {
    if (isEmptyDraft(draftRef.current)) {
      return;
    }

    safelyRun(() => setStoredDraft(EMPTY_COMPOSER_DRAFT));
  }, [setStoredDraft]);

  return { draft, isHydrated, setDraft, clearDraft };
}

function isEmptyDraft({ text, emoticons }: ComposerDraft): boolean {
  return text.length === 0 && emoticons.length === 0;
}

// WARN: Normalizing `name` to `null` (never `undefined`) keeps `Object.keys` identical before and after `JSON.stringify`, so `synced-storage`'s `isEqual` preserves the cached object reference.
function normalizeDraft({ text, emoticons }: ComposerDraft): ComposerDraft {
  if (emoticons.length === 0) {
    return { text, emoticons: NO_EMOTICONS };
  }

  return {
    text,
    emoticons: emoticons.map((emoticon) => ({
      ...emoticon,
      name: emoticon.name ?? null,
    })),
  };
}

// WARN: The stored value is whatever a previous build or hand-edit left in `localStorage`, so every field and the placeholder pairing are validated rather than trusted.
function toValidDraft(stored: unknown): ComposerDraft {
  if (!isRecord(stored)) {
    return EMPTY_COMPOSER_DRAFT;
  }

  const { text, emoticons } = stored;

  if (typeof text !== "string" || !Array.isArray(emoticons)) {
    return EMPTY_COMPOSER_DRAFT;
  }

  if (text.length === 0 && emoticons.length === 0) {
    return EMPTY_COMPOSER_DRAFT;
  }

  if (text.length > MAX_MESSAGE_LENGTH || emoticons.length > MAX_EMOTICON_ID_LOOKUP) {
    return EMPTY_COMPOSER_DRAFT;
  }

  if (countObjectPlaceholders(text) !== emoticons.length) {
    return EMPTY_COMPOSER_DRAFT;
  }

  const seenKeys = new Set<string>();
  const validEmoticons: StagedEmoticon[] = [];

  for (const item of emoticons) {
    const valid = toValidStagedEmoticon(item);

    if (!valid || seenKeys.has(valid.key)) {
      return EMPTY_COMPOSER_DRAFT;
    }

    seenKeys.add(valid.key);
    validEmoticons.push(valid);
  }

  return validEmoticons.length === 0
    ? { text, emoticons: NO_EMOTICONS }
    : { text, emoticons: validEmoticons };
}

function toValidStagedEmoticon(item: unknown): Nullable<StagedEmoticon> {
  if (!isRecord(item)) {
    return null;
  }

  const { key, packId, version, width, height, hasAudio, name, id } = item;

  if (
    typeof key !== "string" ||
    key.length === 0 ||
    !isEmoticonItemId(id) ||
    !isEmoticonPackId(packId) ||
    typeof version !== "number" ||
    !Number.isFinite(version) ||
    version < 0 ||
    typeof width !== "number" ||
    !Number.isFinite(width) ||
    width <= 0 ||
    typeof height !== "number" ||
    !Number.isFinite(height) ||
    height <= 0 ||
    typeof hasAudio !== "boolean" ||
    (name !== undefined && name !== null && typeof name !== "string")
  ) {
    return null;
  }

  return {
    key,
    packId,
    version,
    width,
    height,
    hasAudio,
    name: name ?? null,
    id,
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function isEmoticonItemId(value: unknown): value is EmoticonItemId {
  return typeof value === "string" && isSnowflake(value);
}

function isEmoticonPackId(value: unknown): value is EmoticonPackId {
  return typeof value === "string" && isSnowflake(value);
}
