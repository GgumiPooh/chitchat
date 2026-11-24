"use client";

import type { CalendarSummary, EventOccurrence } from "@/entities/event";
import { useChatStream } from "@/features/chat-stream";
import { syncGoogleCalendar } from "@/features/google-calendar";
import {
  EventDetailDialog,
  EventFormSheet,
  fetchCalendarSummary,
  fetchOccurrences,
} from "@/features/manage-event";
import { useWriteCalendarSnapshot } from "@/features/offline-snapshot";
import {
  CALENDAR_SETTINGS_ROUTE,
  MAX_UPCOMING_EVENTS,
  SSE_SYNC_COALESCE_WINDOW,
  UPCOMING_EVENTS_PAGE_SIZE,
} from "@/shared/config";
import {
  A_MINUTE,
  cn,
  findHoliday,
  listMilestonesInRange,
  occursOnDay,
  shiftMonthKey,
  toMonthKey,
  toMonthStart,
  useDecryptedServerPayload,
  useDocumentBackground,
  type HolidayTable,
  type Maybe,
  type Nullable,
} from "@/shared/lib";
import { OFFLINE_MESSAGES, toOfflineOpenMessage, useOfflineGate } from "@/shared/offline-ux";
import { AppHeader, Container, IconButton, toast, TwoPane } from "@/shared/ui";
import { CalendarMonth, toGridRange } from "@/widgets/calendar-month";
import { toChromeTint } from "@/widgets/chat-room";
import { CalendarCog, Plus } from "lucide-react";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { DDayHero } from "./d-day-hero";
import { DayAgenda } from "./day-agenda";
import { UpcomingCard } from "./upcoming-card";

export type CalendarSeed = {
  holidays: HolidayTable;
  initialDayKey: Maybe<string>;
  initialMonthKey: string;
  initialOccurrences: EventOccurrence[];
  initialSummary: CalendarSummary;
  isGoogleCalendarConnected: boolean;
};

export type CalendarPageProps = {
  className?: string;
  encryptedPayload: string;
};

export type CalendarPageViewProps = {
  className?: string;
  /** REQUIREMENTS.md § 11.7. Every year at once, because a swipe resolves its 빨간 날 without asking for anything. */
  holidays: HolidayTable;
  /** REQUIREMENTS.md § 11.5. The day a chat system notice tapped through to, if any. */
  initialDayKey: Maybe<string>;
  initialMonthKey: string;
  initialOccurrences: EventOccurrence[];
  initialSummary: CalendarSummary;
  isGoogleCalendarConnected?: boolean;
};

export function CalendarPage({ className, encryptedPayload }: CalendarPageProps) {
  const seed = useDecryptedServerPayload<CalendarSeed>(encryptedPayload);

  if (!seed) {
    return <div className={cn("min-h-dvh bg-canvas", className)} />;
  }

  return (
    <CalendarPageView
      className={className}
      holidays={seed.holidays}
      initialDayKey={seed.initialDayKey}
      initialMonthKey={seed.initialMonthKey}
      initialOccurrences={seed.initialOccurrences}
      initialSummary={seed.initialSummary}
      isGoogleCalendarConnected={seed.isGoogleCalendarConnected}
    />
  );
}

// INFO: REQUIREMENTS.md § 11.4. Creating only — an edit is opened from `EventDetailDialog`, which owns the occurrence it is editing.
type FormState = {
  dayKey: string;
  /** Bumped per opening, because `EventFormSheet` seeds its draft once — at mount. */
  token: number;
  /** WARN: A flag rather than dropping the state — the sheet stays mounted through its slide-down, which unmounting would cut short. */
  isOpen: boolean;
};

function CalendarPageView({
  className,
  holidays,
  initialDayKey,
  initialMonthKey,
  initialOccurrences,
  initialSummary,
  isGoogleCalendarConnected = false,
}: CalendarPageViewProps) {
  const router = useRouter();
  const { participants, chatBackgroundBlurhash } = useChatStream();
  // INFO: DESIGN.md § 3.3. The room's own tint, since the hero wears the room's wash; `#app-shell` paints `canvas` over `body`, so this reaches the status bar and nothing the reader scrolls to.
  useDocumentBackground(toChromeTint(chatBackgroundBlurhash) ?? "var(--color-chat-canvas)");
  const [summary, setSummary] = useState(initialSummary);
  const [monthKey, setMonthKey] = useState(initialMonthKey);
  const activeMonthKeyRef = useRef(initialMonthKey);
  useEffect(() => {
    activeMonthKeyRef.current = monthKey;
  }, [monthKey]);
  const [occurrences, setOccurrences] = useState(initialOccurrences);
  // INFO: REQUIREMENTS.md § 16. The loaded month, whichever it is — a mirror labels it stale rather than pretending it is this one.
  useWriteCalendarSnapshot({ holidays, monthKey, occurrences, summary });
  // INFO: § 11.3. A day is always selected, because the agenda under the grid always has one to show — `null` used to mean "no sheet up" and there is no sheet any more.
  const [selectedDayKey, setSelectedDayKey] = useState(initialDayKey ?? initialSummary.todayKey);
  // INFO: The agenda asserts `이 날은 일정이 없어요`, so it must be able to say "not yet" instead — a month still in flight is not an empty day.
  const [isLoadingMonth, setIsLoadingMonth] = useState(false);
  // INFO: REQUIREMENTS.md § 11.4. The row opens the event rather than a menu about it; 수정 and 삭제 live behind the dialog's own control.
  const [detailed, setDetailed] = useState<Nullable<EventOccurrence>>(null);
  const [form, setForm] = useState<Nullable<FormState>>(null);
  // INFO: REQUIREMENTS.md § 11.5.1. 더 보기 widens the page the summary is asked for; the extra row every request adds is what says whether another page exists.
  const [upcomingLimit, setUpcomingLimit] = useState(MAX_UPCOMING_EVENTS);
  const [isExpandingUpcoming, setIsExpandingUpcoming] = useState(false);
  const [isSyncingGoogle, setIsSyncingGoogle] = useState(false);
  const syncGate = useOfflineGate(OFFLINE_MESSAGES.sync);
  const settingsGate = useOfflineGate(toOfflineOpenMessage("캘린더 설정"));

  // WARN: A ref beside the state, because the month reload and the focus refresh fetch the summary too and must ask for the page the reader is on — keyed on `upcomingLimit` instead, the month effect would refetch the grid on every 더 보기.
  const loadedUpcomingLimit = useRef(MAX_UPCOMING_EVENTS);
  const gridRef = useRef<HTMLDivElement>(null);
  // WARN: The month the server already rendered. Without this the mount effect refetches it immediately, replacing correct data with identical data and flashing the grid.
  const loadedMonthKey = useRef(initialMonthKey);
  // WARN: Two quick swipes leave two fetches in flight, and the slower one may land last. Without this counter it wins, and the grid keeps the previous month's dots while `loadedMonthKey` claims the fetch is done — the effect below has already run and will not re-run.
  const requestId = useRef(0);
  const lastSilentRefreshAt = useRef(0);

  const reload = useCallback(async (nextMonthKey: string, options?: { silent?: boolean }) => {
    requestId.current += 1;

    const id = requestId.current;
    const { from, to } = toCarouselGridRange(nextMonthKey);

    if (!options?.silent) {
      setIsLoadingMonth(true);
    }

    try {
      const [nextOccurrences, nextSummary] = await Promise.all([
        fetchOccurrences(from, to),
        fetchCalendarSummary(loadedUpcomingLimit.current + 1),
      ]);

      if (id !== requestId.current) {
        return;
      }

      loadedMonthKey.current = nextMonthKey;

      setOccurrences((previous) =>
        JSON.stringify(previous) === JSON.stringify(nextOccurrences) ? previous : nextOccurrences,
      );
      setSummary((previous) =>
        JSON.stringify(previous) === JSON.stringify(nextSummary) ? previous : nextSummary,
      );

      setDetailed((previous) => {
        if (!previous) {
          return null;
        }
        return (
          nextOccurrences.find(
            (o) => o.event.id === previous.event.id && o.startsAt === previous.startsAt,
          ) ??
          nextOccurrences.find((o) => o.event.id === previous.event.id) ??
          null
        );
      });
    } finally {
      // WARN: Only the newest request may clear the flag, or a slow first fetch landing after a fast second one uncovers the agenda while the month it is showing is still in flight.
      if (id === requestId.current) {
        setIsLoadingMonth(false);
      }
    }
  }, []);

  const handleManualGoogleSync = useCallback(() => {
    syncGate.guard(async () => {
      setIsSyncingGoogle(true);

      try {
        const result = await syncGoogleCalendar();
        await reload(activeMonthKeyRef.current, { silent: true });

        if (result.syncError === "reauth_required") {
          toast.error("Google 계정 재연결이 필요해요");
        } else if (result.syncError === "api_disabled") {
          toast.error("Google Cloud에서 Calendar API를 사용 설정해 주세요");
        } else if (result.syncError) {
          toast.error("동기화하지 못했어요");
        } else if (result.changed || (result.exported ?? 0) > 0) {
          toast.success("Google 캘린더 변경 사항을 반영했어요");
        } else {
          toast.success("이미 최신 상태예요");
        }
      } catch {
        toast.error("동기화하지 못했어요");
      } finally {
        setIsSyncingGoogle(false);
      }
    })();
  }, [reload, syncGate]);

  useEffect(() => {
    if (monthKey !== loadedMonthKey.current) {
      void reload(monthKey).catch(() => toast.error("일정을 불러오지 못했어요"));
    }
  }, [monthKey, reload]);

  // WARN: The mount is skipped through `loadedUpcomingLimit`, because the server render already answered for the first page — without it arriving on 캘린더 spends a request re-fetching what the HTML came with.
  useEffect(() => {
    if (upcomingLimit === loadedUpcomingLimit.current) {
      return;
    }

    loadedUpcomingLimit.current = upcomingLimit;

    void fetchCalendarSummary(upcomingLimit + 1)
      .then(setSummary)
      .catch(() => toast.error("일정을 불러오지 못했어요"))
      .finally(() => setIsExpandingUpcoming(false));
  }, [upcomingLimit]);

  /**
   * REQUIREMENTS.md § 11.1. Recomputed when the app comes back, so one left open
   * across midnight stops showing yesterday's D-day.
   */
  const refreshSilently = useCallback(() => {
    if (document.visibilityState !== "visible") {
      return;
    }

    if (activeMonthKeyRef.current !== loadedMonthKey.current) {
      return;
    }

    const now = Date.now();

    // WARN: § 8.4. Coalesced for the same reason the stream's catch-up is: a desktop window raised from behind another fires `focus` and `visibilitychange` for one return, and this used to spend two summary requests on it.
    if (now - lastSilentRefreshAt.current < SSE_SYNC_COALESCE_WINDOW) {
      return;
    }

    lastSilentRefreshAt.current = now;
    void reload(activeMonthKeyRef.current, { silent: true }).catch(() => undefined);
  }, [reload]);

  useEffect(() => {
    document.addEventListener("visibilitychange", refreshSilently);
    window.addEventListener("focus", refreshSilently);

    return () => {
      document.removeEventListener("visibilitychange", refreshSilently);
      window.removeEventListener("focus", refreshSilently);
    };
  }, [refreshSilently]);

  // INFO: 1-minute silent DB refresh while tab is visible and online.
  useEffect(() => {
    const timer = setInterval(() => {
      if (
        document.visibilityState === "visible" &&
        navigator.onLine &&
        activeMonthKeyRef.current === loadedMonthKey.current
      ) {
        void reload(activeMonthKeyRef.current, { silent: true }).catch(() => undefined);
      }
    }, A_MINUTE);

    return () => clearInterval(timer);
  }, [reload]);

  // WARN: `isExpandingUpcoming` holds the button on screen. The limit steps on the press and the page lands a round trip later, so the summary in hand is briefly one page short (REQUIREMENTS.md § 11.5.1.).
  const hasMoreUpcoming = isExpandingUpcoming || summary.upcoming.length > upcomingLimit;

  return (
    <TwoPane
      className={className}
      panel={
        // INFO: AGENTS.md § 4.1. D-day + month grid — hidden below `md`, where the mobile stack below carries the same two.
        <div className="flex flex-col gap-md p-md">
          <DDayHero className="aspect-[4/5] w-full rounded-lg" summary={summary} />
          <CalendarMonth
            holidays={holidays}
            monthKey={monthKey}
            occurrences={occurrences}
            selectedDayKey={selectedDayKey}
            startDate={summary.startDate}
            todayKey={summary.todayKey}
            onMonthChange={changeMonth}
            onSelectDay={selectDay}
          />
        </div>
      }
    >
      <AppHeader
        // INFO: The title floats over the hero's photo below `lg`, where `ink` would sit on the scrim; at `lg` the hero is in the panel and the canvas is back under it.
        titleClassName="text-on-scrim lg:text-ink"
        hasSidePanel
        title="달력"
        trailing={
          <div className="flex items-center gap-2xs">
            <IconButton
              variant="floating"
              Icon={CalendarCog}
              haptic
              aria-label="캘린더 설정"
              aria-disabled={settingsGate.isBlocked || undefined}
              onClick={settingsGate.guard(() =>
                router.push(`${CALENDAR_SETTINGS_ROUTE}?from=calendar`),
              )}
            />
            <IconButton
              variant="floating"
              Icon={Plus}
              haptic
              aria-label="일정 추가"
              onClick={() => openForm(selectedDayKey)}
            />
          </div>
        }
      />
      {/* INFO: DESIGN.md § 7.9. Full-bleed and outside `Container`, since the hero already fills the device height and sits under the floating header on its own. */}
      {/* WARN: DESIGN.md § 3.4. The box and the photo are both `100lvh` so the hero spans the full device height on standalone PWA and collapsed toolbar without resizing under the reader during scroll, matching the chat wallpaper pixels. */}
      <DDayHero
        className="h-[100lvh] w-full lg:hidden"
        backdropClassName="bottom-auto h-[100lvh]"
        summary={summary}
      />
      {/* INFO: DESIGN.md § 7.12. The header floats over the content; the hero above already clears it, so this offset applies only where the hero drops out at `lg`. */}
      <Container className="space-y-md py-md lg:pt-[calc(var(--app-header-inset)+var(--spacing-md))]">
        {/* INFO: DESIGN.md § 7.9. Under the hero and above the grid, which is affordable because the list is capped and always drawn — it no longer varies between nothing and three rows. */}
        <UpcomingCard
          hasMore={hasMoreUpcoming}
          isLoadingMore={isExpandingUpcoming}
          occurrences={summary.upcoming.slice(0, upcomingLimit)}
          todayKey={summary.todayKey}
          onLoadMore={expandUpcoming}
          onSelect={selectDayFromUpcoming}
        />
        {/* INFO: DESIGN.md § 7.9. `scroll-mt` is what makes `scrollIntoView` clear the floating header (§ 7.12.) rather than parking the first week under it. */}
        <div ref={gridRef} className="scroll-mt-(--app-header-inset) lg:hidden">
          <CalendarMonth
            holidays={holidays}
            monthKey={monthKey}
            occurrences={occurrences}
            selectedDayKey={selectedDayKey}
            startDate={summary.startDate}
            todayKey={summary.todayKey}
            onMonthChange={changeMonth}
            onSelectDay={selectDay}
          />
        </div>
        <DayAgenda
          dayKey={selectedDayKey}
          holiday={findHoliday(selectedDayKey, holidays)}
          holidays={holidays}
          isLoading={isLoadingMonth}
          isSyncingGoogle={isSyncingGoogle}
          milestones={listMilestonesInRange(summary.startDate, selectedDayKey, selectedDayKey)}
          occurrences={occurrences.filter((occurrence) => occursOnDay(occurrence, selectedDayKey))}
          participants={participants}
          onSyncGoogle={isGoogleCalendarConnected ? handleManualGoogleSync : undefined}
          onCreate={() => openForm(selectedDayKey)}
          onSelect={setDetailed}
        />
        {/* INFO: AGENTS.md § 4.1. The desktop form — a sheet becomes a `Modal` at `md` (§ 4.1.'s exception is chat), so calendar renders it inline under the agenda instead. */}
        {!!form && (
          <EventFormSheet
            key={form.token}
            dayKey={form.dayKey}
            isOpen={form.isOpen}
            occurrence={null}
            onClose={() => setForm((previous) => previous && { ...previous, isOpen: false })}
            onSaved={() => void reloadCurrent()}
          />
        )}
      </Container>

      <EventDetailDialog
        occurrence={detailed}
        participants={participants}
        onChanged={() => void reloadCurrent()}
        onClose={() => setDetailed(null)}
      />
    </TwoPane>
  );

  /**
   * WARN: The month follows the day. The upcoming card reaches a year ahead and an
   * adjacent-month cell reaches one month either way, while the agenda's own filter can
   * only see the grid range currently loaded — selecting outside it would leave the agenda
   * on `이 날은 일정이 없어요` for a day the card just said had an event.
   */
  function selectDay(dayKey: string) {
    const nextMonthKey = toMonthKey(dayKey);
    activeMonthKeyRef.current = nextMonthKey;
    setMonthKey(nextMonthKey);
    setSelectedDayKey(dayKey);
  }

  /**
   * WARN: The selection follows the month, and it is the **grid's** range that
   * decides — not the month's. The grid's edge rows carry a week either side and
   * their markers are fetched with it, so a selection there is still on screen and
   * still loaded; dropping it on `toMonthKey` alone discarded 8월 31일 for 9월 1일
   * while 8월 31일 was sitting in the row above.
   */
  function changeMonth(nextMonthKey: string) {
    const { from, to } = toGridRange(nextMonthKey);

    activeMonthKeyRef.current = nextMonthKey;
    setMonthKey(nextMonthKey);
    setSelectedDayKey((current) => {
      if (current >= from && current <= to) {
        return current;
      }

      // INFO: Today rather than the 1st when the swipe lands on this month, so coming back selects the day the screen opened on.
      return nextMonthKey === toMonthKey(summary.todayKey)
        ? summary.todayKey
        : toMonthStart(nextMonthKey);
    });
  }

  /**
   * REQUIREMENTS.md § 11.5. The row's answer is the grid, which is directly below it —
   * so the screen scrolls the month to the top rather than leaving the reader to find
   * the day they just selected.
   */
  function selectDayFromUpcoming(dayKey: string) {
    selectDay(dayKey);
    // INFO: DESIGN.md § 4.7. Reduced motion keeps the destination and drops the travel.
    gridRef.current?.scrollIntoView({
      behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth",
      block: "start",
    });
  }

  function expandUpcoming() {
    // WARN: Raised **here** and not in the effect that follows, so it batches with the step. Set a commit later, the render in between has a stepped limit under a summary that has not caught up, and 더 보기 blinks out under the finger.
    setIsExpandingUpcoming(true);
    setUpcomingLimit((current) => current + UPCOMING_EVENTS_PAGE_SIZE);
  }

  function openForm(dayKey: string) {
    setForm((previous) => ({ dayKey, isOpen: true, token: (previous?.token ?? 0) + 1 }));
  }

  async function reloadCurrent() {
    try {
      await reload(monthKey);
    } catch {
      toast.error("일정을 불러오지 못했어요");
    }
  }
}

// INFO: REQUIREMENTS.md § 11.3. The swipe carousel's side grids need markers too, so a month load asks for the three-month window they and the current grid span, in one request. The previous month's grid start is already the earliest day of the three, and the next month's grid end the latest — no `min`/`max` needed.
function toCarouselGridRange(monthKey: string): { from: string; to: string } {
  return {
    from: toGridRange(shiftMonthKey(monthKey, -1)).from,
    to: toGridRange(shiftMonthKey(monthKey, 1)).to,
  };
}
