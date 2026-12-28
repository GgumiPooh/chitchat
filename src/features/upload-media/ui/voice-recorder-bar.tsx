"use client";

import { MAX_VOICE_DURATION, VOICE_LEVEL_WINDOW, VOICE_PEAK_SCALE } from "@/shared/config";
import { cn, formatDuration, useUnsentWork, type Nullable } from "@/shared/lib";
import { HapticTarget, IconButton } from "@/shared/ui";
import { Check, Square, X } from "lucide-react";
import { useCallback, useLayoutEffect, useState } from "react";
import {
  useVoiceRecorder,
  type VoiceRecorderState,
  type VoiceRecording,
} from "../model/use-voice-recorder";
import { VoiceReviewBar, type VoiceConfirmAction } from "./voice-review-bar";

export type VoiceRecorderBarProps = {
  className?: string;
  levelClassName?: string;
  waveformClassName?: string;
  /**
   * Whether stopping transitions into the in-bar preview/scrub review step before calling `onDone`.
   * Defaults to `true`; callers that already expose their own preview before committing pass `false`.
   */
  canReview?: boolean;
  /** What the final commit button represents: `"send"` draws ↑, `"done"` draws ✓. */
  confirmAction?: VoiceConfirmAction;
  /** REQUIREMENTS.md § 9.3. The finished (and, when `canReview` is enabled, confirmed) recording. */
  onDone: (recording: VoiceRecording) => void;
  /** Every way the bar leaves without a confirmed recording: 취소, a recording dropped for being too short, and a refused microphone alike. */
  onClose: () => void;
};

// INFO: The strip's bar heights, as a percentage of its own box. A silent microphone still shows the floor, so the strip reads as present rather than broken.
const LEVEL_FLOOR = 12;

/**
 * The strip that stands in the composer stack while a voice message is being
 * recorded and reviewed (REQUIREMENTS.md § 9.3., DESIGN.md § 6.6.1.).
 *
 * WARN: It starts the microphone from its own mount, so it may only be mounted
 * inside the gesture that asked for it — `getUserMedia` is gated on a transient
 * activation and iOS additionally refuses a call stack no tap covers.
 */
export function VoiceRecorderBar({
  className,
  levelClassName,
  waveformClassName,
  canReview = true,
  confirmAction = "done",
  onDone,
  onClose,
}: VoiceRecorderBarProps) {
  const [reviewing, setReviewing] = useState<Nullable<VoiceRecording>>(null);

  const handleRecorded = useCallback(
    (recording: VoiceRecording) => {
      if (!canReview) {
        onDone(recording);
        onClose();

        return;
      }

      setReviewing(recording);
    },
    [canReview, onClose, onDone],
  );

  const { state, elapsedMs, levels, start, stop, cancel } = useVoiceRecorder({
    onDone: handleRecorded,
    onCancel: onClose,
  });

  // INFO: REQUIREMENTS.md § 15.1. Both an active microphone and an unconfirmed preview are unsent work — a forced refresh loses a recording with no draft to resume from.
  useUnsentWork(state !== "idle" || reviewing !== null);

  // WARN: The mount is the gesture. Deferring the start to a control inside the bar would spend the tap that opened it and ask for a second one.
  // WARN: A layout effect, never a passive one. React schedules passive effects onto a task of their own that runs after paint, which is off the discrete event's call stack — WebKit gates `getUserMedia` on that stack and refuses the first recording on iOS as `NotAllowedError` without ever asking.
  useLayoutEffect(() => {
    void start().then((didBegin) => {
      // WARN: An engine with no `MediaRecorder` refuses before `requesting`, so `onCancel` never fires — without this the bar stands in the stack over a clock that will never move.
      if (!didBegin) {
        onClose();
      }
    });
    // WARN: `start` alone, and it is stable. Re-running this would open a second stream against a session the first still holds.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (reviewing !== null) {
    return (
      <VoiceReviewBar
        className={className}
        waveformClassName={waveformClassName}
        recording={reviewing}
        confirmAction={confirmAction}
        onConfirm={handleConfirm}
        onReRecord={handleReRecord}
        onDiscard={handleDiscard}
      />
    );
  }

  const isStopDisabled = canReview ? state === "finalizing" : state !== "recording";

  return (
    <div
      className={cn(
        "pointer-events-auto flex items-center gap-xs rounded-full border border-hairline glass py-2xs pr-2xs pl-sm shadow-floating",
        className,
      )}
    >
      {/* INFO: DESIGN.md § 6.6.1. The one place `semantic-error` is not an error — it is the recording indicator every OS draws in that colour, and it pulses so a stalled microphone reads as stalled. */}
      <span
        className="size-2 shrink-0 animate-pulse rounded-full bg-semantic-error"
        aria-hidden="true"
      />
      <span className="shrink-0 text-chat-time text-meta tabular-nums">
        {formatDuration(elapsedMs)}
      </span>
      {/* INFO: `aria-hidden` — the elapsed time beside it already says the recording is running, and a live region ticking at the sample rate would talk over everything else. */}
      <div
        className={cn("flex h-6 min-w-0 flex-1 items-center gap-px", levelClassName)}
        aria-hidden="true"
      >
        {Array.from({ length: VOICE_LEVEL_WINDOW }, (_, index) => (
          <span
            key={index}
            className="flex-1 rounded-full bg-primary/70 transition-[height] duration-75 ease-out"
            style={{
              height: `${toBarHeight(levels[levels.length - VOICE_LEVEL_WINDOW + index])}%`,
            }}
          />
        ))}
      </div>
      {/* INFO: DESIGN.md § 6.6.1. Only shown when there is no review step; otherwise stopping enters review where discard sits away from send. */}
      {!canReview && <IconButton Icon={X} haptic aria-label="녹음 취소" onClick={handleCancel} />}
      {/* WARN: `keepsFocus` for the same reason the send button carries it (DESIGN.md § 6.6.) — the overlay takes the tap, and without it the composer's field blurs and iOS drops the keyboard behind the bar. */}
      <HapticTarget className="inline-flex shrink-0" keepsFocus>
        <button
          className="group inline-flex size-11 shrink-0 cursor-pointer items-center justify-center rounded-full outline-none focus-visible:ring-2 focus-visible:ring-primary disabled:cursor-not-allowed"
          type="button"
          disabled={isStopDisabled}
          aria-label={canReview ? "녹음 중지" : "녹음 완료"}
          onClick={stop}
        >
          {/* INFO: DESIGN.md § 6.6.1. When review follows, a `semantic-error` stop disc signals "stop to preview" instead of looking like an immediate send button. */}
          <span
            className={cn(
              "inline-flex size-9 press-bloom items-center justify-center rounded-full transition-colors",
              canReview
                ? isStopDisabled
                  ? "bg-semantic-error/40 text-on-semantic-error"
                  : "bg-semantic-error text-on-semantic-error group-hover:bg-semantic-error-hover group-active:bg-semantic-error-pressed"
                : isStopDisabled
                  ? "bg-primary-disabled text-on-primary"
                  : "bg-primary text-on-primary group-hover:bg-primary-hover group-active:bg-primary-pressed",
            )}
          >
            {canReview ? (
              <Square className="size-3.5 fill-current" strokeWidth={0} />
            ) : (
              <Check className="size-5" strokeWidth={2} />
            )}
          </span>
        </button>
      </HapticTarget>
      {/* INFO: The only spoken copy here. The clock and the meter are decoration to a screen reader, and this is what says the state changed. */}
      <span className="sr-only" aria-live="polite">
        {toStatusLabel(state, elapsedMs)}
      </span>
    </div>
  );

  function handleCancel() {
    cancel();
    onClose();
  }

  function handleConfirm(recording: VoiceRecording) {
    onDone(recording);
    onClose();
  }

  function handleDiscard() {
    setReviewing(null);
    onClose();
  }

  function handleReRecord() {
    setReviewing(null);
    // WARN: Called synchronously inside the click handler so `getUserMedia` and `AudioContext` run on iOS WebKit's direct tap stack.
    void start().then((didBegin) => {
      if (!didBegin) {
        onClose();
      }
    });
  }
}

// INFO: The stored peaks are integers against `VOICE_PEAK_SCALE`; the live level is the raw `0`–`1` RMS, which never approaches 1 for speech — the multiplier is what makes an ordinary voice fill the strip.
function toBarHeight(level = 0): number {
  return Math.min(LEVEL_FLOOR + level * VOICE_PEAK_SCALE * 2, 100);
}

function toStatusLabel(state: VoiceRecorderState, elapsedMs: number): string {
  if (state === "requesting") {
    return "마이크를 준비하고 있어요";
  }

  if (state === "finalizing") {
    return "녹음을 정리하고 있어요";
  }

  return state === "recording"
    ? `녹음 중 ${formatDuration(elapsedMs)} / 최대 ${formatDuration(MAX_VOICE_DURATION)}`
    : "";
}
