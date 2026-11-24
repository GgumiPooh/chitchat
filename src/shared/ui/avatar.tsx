"use client";

import { toMediaUrl } from "@/shared/config";
import { cn, toId, useOfficeMode, type Maybe, type MediaId, type Nullable } from "@/shared/lib";
import { UserRound } from "lucide-react";
import { Avatar as AvatarPrimitive } from "radix-ui";
import { useMemo, useState } from "react";
import { HapticTarget } from "./haptic-target";
import type { MediaCell } from "./media-cell";
import { MediaViewer } from "./media-viewer";
import { Skeleton } from "./skeleton";
import { toast } from "./sonner";

export type AvatarProps = {
  className?: string;
  /** WARN: The button's own box, for anything `className` cannot reach once `haptic` moves that to the wrapper — borders, focus rings. */
  buttonClassName?: string;
  fallbackClassName?: string;
  src?: Maybe<string>;
  /** REQUIREMENTS.md § 12. The `media` row behind the photo. Resolves `src` and is what the full-screen view reads. */
  mediaId?: Nullable<MediaId>;
  /** Resolved display name. Its first character is the fallback, per DESIGN.md § 7.7. */
  name: string;
  size?: "chat" | "row" | "profile";
  /**
   * Makes the avatar a button that opens the photo full screen.
   *
   * WARN: Off by default, and it must stay off inside another interactive element —
   * the calendar's day agenda renders one inside the row button that opens an event
   * (§ 11.4.), where a nested `button` is invalid markup and swallows that tap.
   */
  canEnlarge?: boolean;
  /** Ticks the Taptic engine when a finger lands on the button. */
  haptic?: boolean;
  /** Passes keepsScroll to HapticTarget so the touch overlay preserves scrolling on lists. */
  keepsScroll?: boolean;
  /**
   * Makes the avatar a button that runs this instead of enlarging the photo.
   *
   * INFO: REQUIREMENTS.md § 12.3. What opens the profile screen. It takes
   * precedence over `canEnlarge`, because the enlargement moved one level in — it
   * is what the avatar *inside* the profile screen does, and one avatar can only
   * mean one thing per screen (§ 12.).
   *
   * WARN: `shared/ui` cannot reach the provider that owns the profile screen (§ 2.),
   * so the tap is wired by whoever renders the avatar. The calendar's day agenda
   * deliberately wires neither this nor `canEnlarge` (§ 12.).
   */
  onClick?: () => void;
};

const SIZE_CLASS_NAME = {
  chat: "size-9",
  row: "size-11",
  profile: "size-18",
};

// INFO: DESIGN.md § 7.7. The inset hairline ring exists at every size so light photos cannot bleed into `canvas`.
export function Avatar({
  className,
  buttonClassName,
  fallbackClassName,
  src,
  mediaId,
  name,
  size = "chat",
  canEnlarge = false,
  haptic = false,
  keepsScroll = false,
  onClick,
}: AvatarProps) {
  const { isOfficeMode } = useOfficeMode();
  const [isViewerOpen, setIsViewerOpen] = useState(false);
  const effectiveMediaId = isOfficeMode ? null : mediaId;
  const resolvedSrc = src ?? (effectiveMediaId ? toMediaUrl(effectiveMediaId) : undefined);
  const [imageStatus, setImageStatus] = useState<"idle" | "loading" | "loaded" | "error">("idle");
  const [trackedSrc, setTrackedSrc] = useState(resolvedSrc);

  if (trackedSrc !== resolvedSrc) {
    setTrackedSrc(resolvedSrc);
    setImageStatus("idle");
  }

  const cells = useMemo(() => {
    if (effectiveMediaId) {
      return [toAvatarCell(effectiveMediaId)];
    }
    if (resolvedSrc) {
      return [toStaticAvatarCell(resolvedSrc)];
    }
    return [];
  }, [effectiveMediaId, resolvedSrc]);
  const isEnlargeable = canEnlarge && cells.length > 0;
  // INFO: A caller-supplied tap works with no photo at all — an initial-letter avatar still names a person whose profile there is to open (DESIGN.md § 7.7.).
  // When Office Mode is active and enlarge is requested, keep the button tappable to inform the user via toast.
  const isTappable = onClick !== undefined || isEnlargeable || (canEnlarge && isOfficeMode);
  // INFO: DESIGN.md § 7.8. A skeleton fills the avatar while the photo fetches; a missing or failed image ends on the § 7.7. initial fallback.
  const isImagePending =
    Boolean(resolvedSrc) && imageStatus !== "loaded" && imageStatus !== "error";

  const handleEnlargeClick = () => {
    if (isOfficeMode) {
      toast("오피스 모드가 켜져 있어 프로필 사진을 볼 수 없어요");
      return;
    }
    setIsViewerOpen(true);
  };

  const face = (
    <AvatarPrimitive.Root
      className={cn(
        "relative flex shrink-0 overflow-hidden rounded-full ring-1 ring-hairline select-none ring-inset",
        // WARN: The button below takes over sizing when it wraps this, or a caller's `size-*` would size the wrapper while the circle kept its own — the calendar's day agenda passes exactly that (§ 11.4.).
        isTappable ? "size-full" : cn(SIZE_CLASS_NAME[size], className),
      )}
    >
      {!!resolvedSrc && (
        <AvatarPrimitive.Image
          className="aspect-square size-full animate-in object-cover duration-200 fade-in"
          src={resolvedSrc}
          alt={name}
          onLoadingStatusChange={setImageStatus}
        />
      )}
      <AvatarPrimitive.Fallback
        className={cn(
          "flex size-full items-center justify-center bg-surface-strong text-title-sm text-meta",
          fallbackClassName,
        )}
      >
        {isImagePending ? (
          <Skeleton className={cn("size-full rounded-full", fallbackClassName)} />
        ) : isOfficeMode ? (
          <UserRound className="size-1/2 text-meta" strokeWidth={1.75} />
        ) : (
          ([...name][0] ?? "")
        )}
      </AvatarPrimitive.Fallback>
    </AvatarPrimitive.Root>
  );

  if (!isTappable) {
    return face;
  }

  const button = (
    <button
      className={cn(
        "shrink-0 cursor-pointer rounded-full transition-opacity outline-none hover:opacity-80 focus-visible:ring-2 focus-visible:ring-primary active:opacity-70",
        SIZE_CLASS_NAME[size],
        !haptic && className,
        buttonClassName,
      )}
      type="button"
      aria-label={onClick ? `${name} 프로필 보기` : `${name} 프로필 사진 크게 보기`}
      onClick={onClick ?? handleEnlargeClick}
    >
      {face}
    </button>
  );

  return (
    <>
      {haptic ? (
        <HapticTarget
          className={cn("inline-flex shrink-0 rounded-full", className)}
          keepsScroll={keepsScroll}
        >
          {button}
        </HapticTarget>
      ) : (
        button
      )}
      {!!isViewerOpen && (
        <MediaViewer cells={cells} initialIndex={0} onClose={() => setIsViewerOpen(false)} />
      )}
    </>
  );
}

/**
 * WARN: `1 / 1` is a fact about the stored object, not a convenience. The profile
 * editor crops every avatar square before it uploads (REQUIREMENTS.md § 12.), which
 * is what lets the viewer reserve a box without a round trip for the real
 * dimensions — an avatar written any other way would show letterboxed here.
 */
function toAvatarCell(mediaId: MediaId): MediaCell {
  return {
    id: mediaId,
    previewUrl: toMediaUrl(mediaId),
    // INFO: The cell is built from an id and nothing else, so the row's own hash is out of reach here — DESIGN.md § 7.8.'s skeleton fills the box instead.
    blurhash: null,
    originalUrl: toMediaUrl(mediaId, "original"),
    // INFO: REQUIREMENTS.md § 9.1. An avatar is never a file attachment — the scope refuses one at registration — so it names none and reports no size the viewer would show.
    filename: null,
    sizeBytes: 0,
    // INFO: No save control. A profile photo is the person, not an attachment they shared, and § 7.10.'s viewer hides the affordance when there is nothing to point it at.
    downloadUrl: null,
    width: 1,
    height: 1,
    durationMs: null,
    isVideo: false,
    // INFO: The finished restructure. An avatar reaches this only by being the one a profile currently wears, so a deleted object would have been unset from the profile before it could be drawn here.
    isDeleted: false,
  };
}

/**
 * Supports static avatars (such as AI provider assets) in the full-screen viewer.
 */
function toStaticAvatarCell(src: string): MediaCell {
  return {
    // WARN: A local asset path worn as a `MediaId` for `MediaCell.id`. It names no row and reaches no endpoints.
    id: toId<MediaId>(src),
    previewUrl: src,
    blurhash: null,
    originalUrl: src,
    filename: null,
    sizeBytes: 0,
    downloadUrl: null,
    width: 1,
    height: 1,
    durationMs: null,
    isVideo: false,
    isDeleted: false,
  };
}
