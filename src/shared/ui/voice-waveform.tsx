"use client";

import { cn, formatDuration, type Nullable, type Optional } from "@/shared/lib";
import {
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent,
  type ReactNode,
} from "react";

export type VoiceWaveformProps = {
  className?: string;
  /** The bar container inside the hit box, for callers that tune vertical padding around the graph. */
  barsClassName?: string;
  /** The playhead indicator shown when `canScrub` is enabled. */
  thumbClassName?: string;
  /** Normalized peaks `0`–`1` — `toVoiceTrack` converts from the stored integer scale. */
  peaks: number[];
  /** Current playback progress `0`–`1`. */
  progress: number;
  durationMs: number;
  /** Whether the shared audio element is currently parked on this clip (controls ARIA position when idle). */
  isActive?: boolean;
  /** Disables seeking and keyboard focus (missing source or offline gate). */
  isDisabled?: boolean;
  /**
   * Enables pointer-capture drag scrubbing with a visible playhead indicator.
   * Keep `false` inside swipe-to-reply chat rows (DESIGN.md § 6.10.).
   */
  canScrub?: boolean;
  "aria-label"?: string;
  "aria-describedby"?: string;
  /** Called when the user commits a seek position (tap, drag release, or keyboard navigation). */
  onSeek: (ratio: number) => void;
  /** Called while dragging with the live ratio, and with `null` once scrubbing ends. */
  onScrubChange?: (ratio: Nullable<number>) => void;
  /** Called when a drag scrub begins, so the caller can pause active playback while dragging. */
  onScrubStart?: () => void;
};

// INFO: A silent sample still has to be a bar — at zero the row reads as a gap in the recording rather than as quiet.
const MIN_PEAK = 0.08;

// INFO: How far an arrow key walks the playhead, as a fraction of the whole. The keyboard has no notion of the pixel width the waveform is drawn at, so the step is in the clip's own terms.
const KEY_STEP = 0.05;

/**
 * Interactive waveform timeline shared by `VoicePlayer` (tap-only inside chat rows)
 * and `VoiceReviewBar` (tap and drag scrubbing before sending, REQUIREMENTS.md § 9.3.).
 */
export function VoiceWaveform({
  className,
  barsClassName,
  thumbClassName,
  peaks,
  progress,
  durationMs,
  isActive = false,
  isDisabled = false,
  canScrub = false,
  "aria-label": ariaLabel = "재생 위치",
  "aria-describedby": ariaDescribedBy,
  onSeek,
  onScrubChange,
  onScrubStart,
}: VoiceWaveformProps) {
  const [scrubRatio, setScrubRatio] = useState<Nullable<number>>(null);
  const pointerIdRef = useRef<Nullable<number>>(null);
  // INFO: Two copies of one bar row, the upper clipped to the playhead — the alternative recolours every bar on every frame, and a row inside the virtualizer cannot afford that.
  const bars = useMemo(() => renderBars(peaks, barsClassName), [peaks, barsClassName]);
  const isScrubbing = scrubRatio !== null;
  const displayProgress = clamp(scrubRatio ?? (isActive ? progress : 0));
  const displayPositionMs = Math.round(displayProgress * durationMs);

  return (
    <div
      className={cn(
        "relative h-8 w-full rounded-xs text-meta-soft transition-colors outline-none focus-visible:ring-2 focus-visible:ring-primary",
        canScrub && !isDisabled && "touch-none select-none",
        isDisabled ? "cursor-default" : "cursor-pointer hover:text-meta active:text-ink",
        className,
      )}
      role="slider"
      tabIndex={isDisabled ? -1 : 0}
      aria-label={ariaLabel}
      aria-valuemin={0}
      aria-valuemax={Math.round(durationMs)}
      aria-valuenow={displayPositionMs}
      aria-valuetext={formatDuration(displayPositionMs)}
      aria-disabled={isDisabled}
      aria-describedby={ariaDescribedBy}
      onPointerDown={handlePointerDown}
      onPointerMove={canScrub ? handlePointerMove : undefined}
      onPointerUp={canScrub ? handlePointerUp : undefined}
      onPointerCancel={canScrub ? handlePointerCancel : undefined}
      onKeyDown={handleKeyDown}
    >
      {bars}
      <div
        className="pointer-events-none absolute inset-0 text-primary"
        style={{ clipPath: `inset(0 ${(1 - displayProgress) * 100}% 0 0)` }}
        aria-hidden
      >
        {bars}
      </div>
      {Boolean(canScrub && !isDisabled) && (
        <span
          className={cn(
            "pointer-events-none absolute top-1/2 -translate-x-1/2 -translate-y-1/2 rounded-full bg-primary ring-2 ring-canvas transition-[height,width] duration-100",
            isScrubbing ? "h-8 w-1" : "h-6 w-[3px]",
            thumbClassName,
          )}
          style={{ left: `${displayProgress * 100}%` }}
          aria-hidden
        />
      )}
    </div>
  );

  function handlePointerDown(event: PointerEvent<HTMLDivElement>) {
    if (isDisabled || !event.isPrimary || event.button > 0) {
      return;
    }

    const ratio = toPointerRatio(event);

    if (ratio === undefined) {
      return;
    }

    if (!canScrub) {
      // INFO: DESIGN.md § 6.10. A tap, never a drag, so the chat row's sideways swipe-to-reply stays intact.
      onSeek(ratio);

      return;
    }

    event.currentTarget.setPointerCapture(event.pointerId);
    pointerIdRef.current = event.pointerId;
    setScrubRatio(ratio);
    onScrubChange?.(ratio);
    onScrubStart?.();
  }

  function handlePointerMove(event: PointerEvent<HTMLDivElement>) {
    if (pointerIdRef.current !== event.pointerId) {
      return;
    }

    const ratio = toPointerRatio(event);

    if (ratio === undefined) {
      return;
    }

    setScrubRatio(ratio);
    onScrubChange?.(ratio);
  }

  function handlePointerUp(event: PointerEvent<HTMLDivElement>) {
    if (pointerIdRef.current !== event.pointerId) {
      return;
    }

    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }

    const ratio = toPointerRatio(event) ?? scrubRatio ?? displayProgress;

    pointerIdRef.current = null;
    setScrubRatio(null);
    onScrubChange?.(null);
    // WARN: Committed inside `pointerup`, which WebKit counts as a user activation for `HTMLAudioElement.play()`.
    onSeek(ratio);
  }

  function handlePointerCancel(event: PointerEvent<HTMLDivElement>) {
    if (pointerIdRef.current !== event.pointerId) {
      return;
    }

    pointerIdRef.current = null;
    setScrubRatio(null);
    onScrubChange?.(null);
  }

  function handleKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (isDisabled) {
      return;
    }

    // INFO: DESIGN.md § 3.2. The pointer affordance is the tap/scrub; these are what a slider owes a keyboard.
    let nextRatio: Optional<number>;

    if (event.key === "ArrowRight") {
      nextRatio = clamp(displayProgress + KEY_STEP);
    } else if (event.key === "ArrowLeft") {
      nextRatio = clamp(displayProgress - KEY_STEP);
    } else if (event.key === "Home") {
      nextRatio = 0;
    } else if (event.key === "End") {
      nextRatio = 1;
    }

    if (nextRatio === undefined) {
      return;
    }

    event.preventDefault();
    onSeek(nextRatio);
  }
}

function toPointerRatio(event: PointerEvent<HTMLDivElement>): Optional<number> {
  const { left, width } = event.currentTarget.getBoundingClientRect();

  if (width <= 0) {
    return undefined;
  }

  return clamp((event.clientX - left) / width);
}

function clamp(ratio: number): number {
  return Math.min(Math.max(ratio, 0), 1);
}

// INFO: `bg-current` on every bar, so one memoized row serves both the unplayed track and the clipped fill over it — the two differ by a `text-*` class on their wrapper and nothing else.
function renderBars(peaks: number[], barsClassName?: string): ReactNode {
  const bars: ReactNode[] = [];

  for (let slot = 0; slot < peaks.length; slot += 1) {
    bars.push(
      <span
        key={`bar-${slot}`}
        className="min-h-0.5 min-w-0 flex-1 rounded-full bg-current"
        style={{ height: `${Math.min(Math.max(peaks[slot], MIN_PEAK), 1) * 100}%` }}
      />,
    );
  }

  return (
    <div
      className={cn(
        "pointer-events-none absolute inset-x-0 inset-y-1 flex items-center gap-px",
        barsClassName,
      )}
      aria-hidden
    >
      {/* INFO: A clip whose peaks never arrived still has to draw a track for the fill to run along, or the row loses its playhead entirely. */}
      {peaks.length === 0 ? <span className="h-0.5 w-full rounded-full bg-current" /> : bars}
    </div>
  );
}
