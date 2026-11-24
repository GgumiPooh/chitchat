"use client";

import type { CalendarSummary } from "@/entities/event";
import type { Participant } from "@/entities/user";
import { useChatStream } from "@/features/chat-stream";
import { useProfileViewer } from "@/features/view-profile";
import { toMediaUrl } from "@/shared/config";
import {
  cn,
  formatDate,
  useOfficeMode,
  type Maybe,
  type Nullable,
  type UserId,
} from "@/shared/lib";
import { Avatar, PreloadImage } from "@/shared/ui";
import { Heart } from "lucide-react";

export type DDayHeroProps = {
  className?: string;
  // WARN: DESIGN.md § 3.4. The mobile caller holds the photo at `100lvh` so it is the same pixels as the chat wallpaper; the `lg` panel's 4:5 box takes no viewport unit and leaves it `inset-0`.
  backdropClassName?: string;
  summary: CalendarSummary;
};

/**
 * DESIGN.md § 7.9. The screen's single focal point, and the only place `display-xl`
 * appears in the app.
 *
 * INFO: Every number here is resolved on the server (REQUIREMENTS.md § 11.1.), so
 * a device with a skewed clock cannot show the two users different counts.
 */
export function DDayHero({ className, backdropClassName, summary }: DDayHeroProps) {
  const { isOfficeMode } = useOfficeMode();
  const { chatBackgroundMediaId, chatBackgroundBlurhash, participants } = useChatStream();
  const effectiveChatBackgroundMediaId = isOfficeMode ? null : chatBackgroundMediaId;
  const first = resolveParticipant(participants, summary.firstUserId, 0);
  const second = resolveParticipant(participants, summary.secondUserId, 1);

  return (
    <section
      className={cn("relative isolate flex flex-col overflow-hidden", className)}
      aria-label="함께한 날"
    >
      {effectiveChatBackgroundMediaId ? (
        <PreloadImage
          className={cn("absolute inset-0 -z-10", backdropClassName)}
          imgClassName="size-full object-cover"
          placeholderClassName="bg-primary"
          src={toMediaUrl(effectiveChatBackgroundMediaId, "original")}
          blurhash={chatBackgroundBlurhash}
          hasSkeleton={false}
          alt=""
        />
      ) : (
        <div className="absolute inset-0 -z-10 bg-primary" />
      )}
      {/* WARN: DESIGN.md § 7.16. The chat wallpaper's own wash, at the 20% `ChatBackdrop` and `toChromeTint` carry — the calendar borrows the room's photo and must borrow its tone with it. */}
      <div className="absolute inset-0 -z-10 bg-chat-scrim/20" />

      <div className="flex flex-1 flex-col items-center justify-center gap-xs px-lg text-center text-on-scrim">
        <p className="text-title-md">함께한 지</p>
        <p className="text-display-xl">{summary.dayCount.toLocaleString()}</p>
        <div>
          <p className="text-body-lg">{formatDate(summary.startDate)}</p>
          {!!summary.nextMilestone && (
            <p className="text-body-md">
              {summary.nextMilestone.label}까지 {summary.nextMilestone.daysLeft}일
            </p>
          )}
        </div>
      </div>

      {/* INFO: DESIGN.md § 3.4. `--bottom-inset` is the tab bar's height — the hero is the one screen whose bottom edge sits under it rather than above `RouteTransition`'s trailing space. */}
      {/* WARN: Fixed badge width (`w-28`) and `items-start` with an `h-18` heart wrapper keep the heart exactly centered between the avatars regardless of nickname length. Under shrink-wrap, an asymmetric nickname shifted the heart off-center. */}
      <div className="flex max-w-full items-start justify-center gap-xs px-xs pb-[calc(var(--bottom-inset,0px)+var(--spacing-xl))]">
        <PersonBadge participant={first} />
        <div className="flex h-18 shrink-0 items-center">
          <Heart className="size-8 fill-hero-heart stroke-hero-outline" strokeWidth={1} />
        </div>
        <PersonBadge participant={second} />
      </div>
    </section>
  );
}

type PersonBadgeProps = {
  className?: string;
  participant: Maybe<Participant>;
};

// INFO: REQUIREMENTS.md § 12.3. Opens the profile screen, as the chat panel's partner block does — `onClick` rather than `canEnlarge`, since one avatar can only do one of the two.
function PersonBadge({ className, participant }: PersonBadgeProps) {
  const { openProfile } = useProfileViewer();

  if (!participant) {
    return null;
  }

  return (
    <div className={cn("flex w-28 min-w-0 flex-col items-center gap-2xs", className)}>
      {/* INFO: A border, not a ring — `Avatar`'s own ring is inset and the photo paints over it, so a ring here never shows. */}
      {/* WARN: DESIGN.md § 7.15.1. `keepsScroll` — the hero sits on the document scroller, and a bare switch overlay took a scroll that began on the avatar and never let the page move. */}
      <Avatar
        buttonClassName="border-2 border-hero-outline"
        haptic
        keepsScroll
        name={participant.name}
        mediaId={participant.avatarMediaId}
        size="profile"
        onClick={() => openProfile(participant.id)}
      />
      <p className="line-clamp-3 w-full text-center text-title-sm break-all text-on-scrim">
        {participant.name}
      </p>
    </div>
  );
}

// INFO: Falls back to the participants' own order when an id is missing or stale — a fresh couple has no `couple_settings` row yet to name one.
function resolveParticipant(
  participants: Participant[],
  id: Nullable<UserId>,
  fallbackIndex: number,
): Maybe<Participant> {
  return participants.find((participant) => participant.id === id) ?? participants[fallbackIndex];
}
