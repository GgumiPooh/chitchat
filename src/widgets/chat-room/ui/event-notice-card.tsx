"use client";

import type { ChatMessage, MessageReaction } from "@/entities/message";
import type { Participant } from "@/entities/user";
import { ReactionBadges, type ReactionPayload } from "@/features/react-message";
import { CALENDAR_DAY_PARAM, CALENDAR_ROUTE, MESSAGE_FLASH_DURATION } from "@/shared/config";
import type { SystemAction } from "@/shared/db";
import {
  cn,
  formatMonthDay,
  formatTime,
  LONG_PRESS_TARGET_CLASS,
  toDayKey,
  useLongPress,
  type LongPressPoint,
  type Maybe,
  type Nullable,
  type Optional,
  type UserId,
} from "@/shared/lib";
import { HapticTarget, IconButton, Link } from "@/shared/ui";
import {
  Bell,
  Bookmark,
  Calendar,
  CalendarClock,
  CalendarDays,
  CalendarPlus,
  CalendarX,
  ChevronRight,
  CornerUpLeft,
  CornerUpRight,
  Heart,
} from "lucide-react";
import { useRouter } from "next/navigation";
import type { CSSProperties, MouseEvent } from "react";
import { useSwipeToReply } from "../model/use-swipe-to-reply";

export type EventNoticeCardProps = {
  className?: string;
  cardClassName?: string;
  message: ChatMessage;
  sender: Optional<Participant>;
  senderName: string;
  currentUserId?: UserId;
  isMine?: boolean;
  isSelecting?: boolean;
  isBookmarked?: boolean;
  isHighlighted?: boolean;
  unreadCount?: number;
  readerTotal?: number;
  reactions?: MessageReaction[];
  onReply?: () => void;
  onToggleReaction?: (reaction: ReactionPayload) => void;
  onOpenEvent?: (message: ChatMessage) => void;
  onLongPress?: (anchor: HTMLElement, point: LongPressPoint) => void;
};

const FLASH_STYLE: CSSProperties = {
  animationDuration: `${MESSAGE_FLASH_DURATION}ms`,
};

function toCalendarHref(message: ChatMessage): string {
  if (!message.eventStartsAt) {
    return CALENDAR_ROUTE;
  }
  const params = new URLSearchParams({ [CALENDAR_DAY_PARAM]: toDayKey(message.eventStartsAt) });
  return `${CALENDAR_ROUTE}?${params}`;
}

function formatEventDateLabel(startsAt: Nullable<string>): string {
  if (!startsAt) {
    return "";
  }
  const date = new Date(startsAt);
  const weekdays = ["일", "월", "화", "수", "목", "금", "토"];
  const weekday = weekdays[date.getDay()];
  return `${formatMonthDay(date)} (${weekday}) ${formatTime(date)}`;
}

function getEventBadge(action: Maybe<SystemAction>) {
  switch (action) {
    case "event_created":
      return {
        label: "일정 등록",
        Icon: CalendarPlus,
        badgeClass: "bg-primary-tint/70 text-primary",
      };
    case "event_rescheduled":
      return {
        label: "일정 변경",
        Icon: CalendarClock,
        badgeClass: "bg-event-honey/15 text-event-honey",
      };
    case "event_deleted":
      return {
        label: "일정 삭제",
        Icon: CalendarX,
        badgeClass: "bg-surface-pressed text-meta",
      };
    case "event_reminder":
    default:
      return {
        label: "다가오는 일정",
        Icon: Bell,
        badgeClass: "bg-ai-tint/70 text-ai",
      };
  }
}

export function EventNoticeCard({
  className,
  cardClassName,
  message,
  sender,
  senderName,
  currentUserId,
  isMine = false,
  isSelecting = false,
  isBookmarked = false,
  isHighlighted = false,
  unreadCount = 0,
  readerTotal = 0,
  reactions = [],
  onReply,
  onToggleReaction,
  onOpenEvent,
  onLongPress,
}: EventNoticeCardProps) {
  const router = useRouter();

  const isReminder = message.systemAction === "event_reminder";
  const isDeleted = message.systemAction === "event_deleted";
  const timeString = formatTime(message.createdAt);
  const href = toCalendarHref(message);
  const dateLabel = formatEventDateLabel(message.eventStartsAt);
  const badge = getEventBadge(message.systemAction);

  const actorName = sender?.name ?? (isMine ? "나" : senderName);
  const baseName =
    actorName.endsWith("님") && actorName.length > 1 ? actorName.slice(0, -1) : actorName;
  const senderTitle = "캘린더 알리미";

  const swipe = useSwipeToReply(isSelecting ? undefined : onReply, false);

  const longPressHandlers = useLongPress(
    !isSelecting && onLongPress ? (point, element) => onLongPress(element, point) : undefined,
    { onFire: swipe.cancel },
  );

  const handleClick = (event: MouseEvent<HTMLAnchorElement>) => {
    if (!isDeleted && message.eventId && onOpenEvent) {
      event.preventDefault();
      onOpenEvent(message);
    }
  };

  const renderAnnouncement = () => {
    if (isReminder) {
      return <span>곧 예정된 일정이 다가오고 있어요!</span>;
    }

    const subject =
      baseName === "나" ? (
        <span className="font-semibold text-ink">내가</span>
      ) : (
        <>
          <span className="font-semibold text-ink">{baseName}</span>님이
        </>
      );

    if (message.systemAction === "event_created") {
      return <span>{subject} 새 일정을 캘린더에 추가했어요</span>;
    }
    if (message.systemAction === "event_rescheduled") {
      return <span>{subject} 일정을 변경했어요</span>;
    }
    if (message.systemAction === "event_deleted") {
      return <span>{subject} 일정을 삭제했어요</span>;
    }
    return <span>캘린더 일정 알림</span>;
  };

  const BadgeIcon = badge.Icon;

  return (
    <div
      className={cn(
        "group/row flex items-start gap-xs px-md pt-sm",
        isHighlighted && "message-flash",
        className,
      )}
      style={isHighlighted ? FLASH_STYLE : undefined}
    >
      {/* 1. Calendar Bot Avatar */}
      <HapticTarget keepsScroll>
        <button
          className={cn(
            "flex size-9 shrink-0 cursor-pointer items-center justify-center rounded-full shadow-xs ring-1 transition-transform outline-none hover:scale-105 focus-visible:ring-2 focus-visible:ring-offset-2 active:scale-95",
            isReminder
              ? "bg-ai-tint text-ai ring-ai/25 focus-visible:ring-ai"
              : "bg-primary-tint text-primary ring-primary/25 focus-visible:ring-primary",
          )}
          type="button"
          aria-label="캘린더 열기"
          onClick={() => router.push(href)}
        >
          <CalendarDays className="size-4.5" strokeWidth={2} />
        </button>
      </HapticTarget>

      {/* 2. Main Column */}
      <div
        className={cn(
          "relative flex flex-col gap-2xs transition-[max-width] duration-(--duration-state) ease-out motion-reduce:transition-none",
          isSelecting ? "max-w-[calc(100%-84px)]" : "max-w-[calc(100%-44px)]",
          onReply && "touch-pan-y",
          !swipe.isDragging && "transition-transform duration-200",
        )}
        style={{ transform: `translateX(${swipe.offset}px)` }}
        {...swipe.handlers}
      >
        {renderPullIndicator()}

        {/* Sender Name */}
        <span className="px-2xs text-chat-name text-chat-sender [[data-wallpaper]_&]:on-wallpaper">
          {senderTitle}
        </span>

        {/* Card + Time beside it */}
        <div className="flex max-w-full items-end gap-2xs">
          <Link
            className={cn(
              "group relative flex max-w-[340px] min-w-0 cursor-pointer flex-col overflow-hidden rounded-2xl border p-md text-left transition-all outline-none",
              "shadow-card border-primary/30 bg-canvas",
              "hover:border-primary/50 hover:shadow-floating active:scale-[0.99]",
              "focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2",
              LONG_PRESS_TARGET_CLASS,
              cardClassName,
            )}
            href={href}
            onClick={handleClick}
            {...longPressHandlers}
          >
            {/* Top Header Badge */}
            <div className="flex items-center">
              <span
                className={cn(
                  "inline-flex shrink-0 items-center gap-1 rounded-full px-2 py-0.5 text-caption font-semibold whitespace-nowrap",
                  badge.badgeClass,
                )}
              >
                <BadgeIcon className="size-3" aria-hidden />
                <span>{badge.label}</span>
              </span>
            </div>

            {/* Subtext Announcement & Title */}
            <div className="mt-sm flex flex-col gap-1">
              <p className="text-caption break-keep text-meta">{renderAnnouncement()}</p>
              <h4 className="line-clamp-2 text-body-md leading-snug font-bold tracking-tight text-ink">
                {message.eventTitle ? `“${message.eventTitle}”` : "일정"}
              </h4>
              {!!dateLabel && (
                <div className="mt-1 flex items-center gap-1.5 text-caption text-meta">
                  <Calendar className="size-3.5 shrink-0 text-meta" />
                  <span className="truncate">{dateLabel}</span>
                </div>
              )}
            </div>

            {/* Action Callout Button */}
            <div className="mt-md flex items-center justify-between rounded-xl bg-surface-soft px-3 py-2.5 transition-colors group-hover:bg-primary-tint/40">
              <div className="flex items-center gap-2">
                <div className="flex size-7 items-center justify-center rounded-full bg-primary text-on-primary shadow-xs">
                  <Calendar className="size-3.5" />
                </div>
                <span className="text-button-sm font-semibold text-ink">
                  {isDeleted ? "해당 날짜 캘린더 보기" : "일정 상세 확인하기"}
                </span>
              </div>
              <ChevronRight className="size-4 text-meta transition-transform group-hover:translate-x-0.5 group-hover:text-primary" />
            </div>
          </Link>

          {/* Time beside bubble */}
          <div className="relative flex w-[68px] shrink-0 flex-col items-start pb-0.5 text-chat-time whitespace-nowrap text-chat-meta select-none [[data-wallpaper]_&]:on-wallpaper">
            <div
              className={cn(
                "flex flex-col items-start transition-opacity",
                onReply && "group-focus-within/row:opacity-0 group-hover/row:opacity-0",
              )}
            >
              {!!(unreadCount > 0 || isBookmarked) && (
                <span className="flex h-[1lh] items-center gap-1">
                  {unreadCount > 0 &&
                    (readerTotal === 1 ? (
                      <span
                        className="flex items-center text-unread"
                        role="img"
                        aria-label="읽지 않음"
                      >
                        <Heart className="size-2.5 fill-current" strokeWidth={0} />
                      </span>
                    ) : (
                      <span
                        className="text-unread tabular-nums"
                        aria-label={`읽지 않음 ${unreadCount}`}
                      >
                        {unreadCount}
                      </span>
                    ))}
                  {!!isBookmarked && (
                    <span className="flex items-center" role="img" aria-label="책갈피">
                      <Bookmark className="size-3 fill-current" />
                    </span>
                  )}
                </span>
              )}
              <time dateTime={message.createdAt}>{timeString}</time>
            </div>
            {renderHoverActions()}
          </div>
        </div>

        {reactions.length > 0 && !!currentUserId && !!onToggleReaction && (
          <ReactionBadges
            className="justify-start"
            reactions={reactions}
            currentUserId={currentUserId}
            onToggleReaction={onToggleReaction}
          />
        )}
      </div>
    </div>
  );

  function renderPullIndicator() {
    if (!onReply || swipe.offset === 0) {
      return null;
    }

    return (
      <span
        className={cn(
          "pointer-events-none absolute top-1/2 right-full mr-2xs flex size-8 -translate-y-1/2 items-center justify-center rounded-full transition-colors",
          swipe.isArmed ? "bg-primary text-on-primary" : "bg-surface-soft text-meta",
        )}
        aria-hidden
      >
        <CornerUpRight className="size-4" strokeWidth={1.75} />
      </span>
    );
  }

  function renderHoverActions() {
    if (!onReply) {
      return null;
    }

    return (
      <div
        className={cn(
          "absolute bottom-0 left-0 flex w-fit items-center gap-0.5 rounded-full border border-hairline bg-surface-soft px-1 py-0.5 shadow-raised",
          // WARN: DESIGN.md § 6.3. `w-fit left-0` on the bubble's own edge of the 68px slot, never `inset-x-0` — a row with 답장 alone would otherwise stretch the pill across the slot and hang half of it empty.
          // INFO: `hover:` already resolves under `@media (hover: hover)`, so a touch device never reveals these and never has to.
          "pointer-events-none opacity-0 transition-opacity group-hover/row:pointer-events-auto group-hover/row:opacity-100 focus-within:pointer-events-auto focus-within:opacity-100",
        )}
      >
        <IconButton
          className="size-7"
          iconClassName="size-4"
          Icon={CornerUpLeft}
          aria-label="답장"
          onClick={onReply}
        />
      </div>
    );
  }
}
