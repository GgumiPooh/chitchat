"use client";

import { toVoiceTrack } from "@/shared/config";
import {
  cn,
  formatDuration,
  isVoiceActive,
  stopVoice,
  useKeepAwake,
  useVoicePlayback,
  type Nullable,
} from "@/shared/lib";
import { HapticTarget, IconButton, VoiceWaveform } from "@/shared/ui";
import { ArrowUp, Check, Pause, Play, RotateCcw, Trash2 } from "lucide-react";
import { useEffect, useState } from "react";
import type { VoiceRecording } from "../model/use-voice-recorder";

export type VoiceConfirmAction = "send" | "done";

export type VoiceReviewBarProps = {
  className?: string;
  waveformClassName?: string;
  recording: VoiceRecording;
  /** What the final commit button represents: `"send"` draws ↑, `"done"` draws ✓. */
  confirmAction?: VoiceConfirmAction;
  onConfirm: (recording: VoiceRecording) => void;
  /** Called synchronously inside the click gesture so the caller can open a fresh microphone capture on iOS WebKit. */
  onReRecord: () => void;
  onDiscard: () => void;
};

// INFO: Dragging to the very right edge parks at the end instead of playing and immediately triggering `ended`'s rewind.
const END_SCRUB_THRESHOLD = 0.995;

/**
 * The post-recording preview bar (REQUIREMENTS.md § 9.3., DESIGN.md § 6.6.1.).
 *
 * Lets the sender play, pause, scrub to any timestamp on the recorded waveform,
 * re-record, or discard before committing the clip.
 */
export function VoiceReviewBar({
  className,
  waveformClassName,
  recording,
  confirmAction = "send",
  onConfirm,
  onReRecord,
  onDiscard,
}: VoiceReviewBarProps) {
  const [previewUrl, setPreviewUrl] = useState<Nullable<string>>(null);
  const [scrubRatio, setScrubRatio] = useState<Nullable<number>>(null);

  // WARN: Minted and revoked inside one effect, never from a `useState` initializer — StrictMode's setup → cleanup → setup would otherwise leave the shared audio element on a revoked blob URL.
  useEffect(() => {
    const url = URL.createObjectURL(recording.file);

    // eslint-disable-next-line react-hooks/set-state-in-effect -- The object URL is an external resource tied to the effect's cleanup.
    setPreviewUrl(url);

    // WARN: REQUIREMENTS.md § 9.3. `stopVoice()` before revoking, guarded on `isVoiceActive` so dismissing this preview never cuts off another bubble's playback.
    return () => {
      if (isVoiceActive(url)) {
        stopVoice();
      }
      URL.revokeObjectURL(url);
    };
  }, [recording.file]);

  const {
    isActive,
    isPlaying,
    positionMs,
    progress,
    resolvedDurationMs,
    toggle,
    pause,
    seekToRatio,
  } = useVoicePlayback(previewUrl, recording.durationMs);

  // INFO: REQUIREMENTS.md § 8.4.1. Listening back to a two-minute clip is hands-off, so keep the idle sleep overlay from landing over the preview controls.
  useKeepAwake(isPlaying);

  const peaks = toVoiceTrack(recording.peaks)?.peaks ?? [];
  const isScrubbing = scrubRatio !== null;
  const displayPositionMs = isScrubbing
    ? scrubRatio * resolvedDurationMs
    : isActive
      ? positionMs
      : 0;
  const isSendAction = confirmAction === "send";

  return (
    <div
      className={cn(
        "pointer-events-auto flex flex-col gap-2xs rounded-xl border border-hairline glass p-xs shadow-floating",
        className,
      )}
      role="region"
      aria-label="녹음 미리 듣기"
    >
      <div className="flex items-center gap-xs">
        <HapticTarget className="inline-flex shrink-0" keepsFocus>
          <button
            className="group inline-flex size-11 shrink-0 cursor-pointer items-center justify-center rounded-full outline-none focus-visible:ring-2 focus-visible:ring-primary disabled:cursor-not-allowed"
            type="button"
            disabled={previewUrl === null}
            aria-label={isPlaying ? "일시정지" : "미리 듣기"}
            onClick={toggle}
          >
            {/* INFO: DESIGN.md § 2.1., § 6.6.1. Tinted accent disc keeps playback visually subordinate to the solid `primary` send disc below. */}
            <span className="inline-flex size-9 press-bloom items-center justify-center rounded-full bg-primary-tint text-primary transition-colors group-hover:bg-primary/20 group-active:bg-primary/25">
              {isPlaying ? (
                <Pause className="size-4 fill-current" strokeWidth={1.75} />
              ) : (
                <Play className="size-4 translate-x-px fill-current" strokeWidth={1.75} />
              )}
            </span>
          </button>
        </HapticTarget>
        {/* INFO: DESIGN.md § 3.2., § 6.6.1. Full 44px touch target (`h-11`) with pointer-capture scrubbing — outside swipe-to-reply rows, so dragging the waveform is free of competing gestures. */}
        <VoiceWaveform
          className={cn("h-11 min-w-0 flex-1", waveformClassName)}
          barsClassName="inset-y-2"
          peaks={peaks}
          progress={progress}
          durationMs={resolvedDurationMs}
          isActive={isActive}
          isDisabled={previewUrl === null}
          canScrub
          aria-label="녹음 미리 듣기 재생 위치"
          onSeek={handleSeek}
          onScrubStart={handleScrubStart}
          onScrubChange={setScrubRatio}
        />
        <span
          className={cn(
            "shrink-0 pr-2xs text-chat-time tabular-nums transition-colors",
            isScrubbing ? "text-primary" : "text-meta",
          )}
          aria-hidden="true"
        >
          {formatDuration(displayPositionMs)} / {formatDuration(resolvedDurationMs)}
        </span>
      </div>
      <div className="flex items-center justify-between">
        <IconButton
          className="text-meta hover:text-semantic-error"
          Icon={Trash2}
          haptic
          aria-label="녹음 취소"
          onClick={handleDiscard}
        />
        <HapticTarget className="inline-flex shrink-0" keepsFocus>
          <button
            className="inline-flex min-h-11 cursor-pointer items-center gap-2xs rounded-full px-sm text-button-sm text-meta transition-colors outline-none hover:bg-surface-soft hover:text-ink focus-visible:ring-2 focus-visible:ring-primary active:bg-surface-pressed"
            type="button"
            onClick={handleReRecord}
          >
            <RotateCcw className="size-4 shrink-0" strokeWidth={1.75} />
            <span>다시 녹음</span>
          </button>
        </HapticTarget>
        {/* WARN: `keepsFocus` for the same reason the composer's send button carries it (DESIGN.md § 6.6.) — without it iOS blurs the field and drops the keyboard behind the bar. */}
        <HapticTarget className="inline-flex shrink-0" keepsFocus>
          <button
            className="group inline-flex size-11 shrink-0 cursor-pointer items-center justify-center rounded-full outline-none focus-visible:ring-2 focus-visible:ring-primary"
            type="button"
            aria-label={isSendAction ? "음성 메시지 보내기" : "녹음 완료"}
            onClick={handleConfirm}
          >
            <span className="inline-flex size-9 press-bloom items-center justify-center rounded-full bg-primary text-on-primary group-hover:bg-primary-hover group-active:bg-primary-pressed">
              {isSendAction ? (
                <ArrowUp className="size-5" strokeWidth={2} />
              ) : (
                <Check className="size-5" strokeWidth={2} />
              )}
            </span>
          </button>
        </HapticTarget>
      </div>
      <span className="sr-only" aria-live="polite">
        {isSendAction
          ? `녹음이 완료됐어요. 길이 ${formatDuration(resolvedDurationMs)}. 미리 듣거나 보낼 수 있어요`
          : `녹음이 완료됐어요. 길이 ${formatDuration(resolvedDurationMs)}. 미리 듣거나 완료할 수 있어요`}
      </span>
    </div>
  );

  function handleScrubStart() {
    if (isPlaying) {
      pause();
    }
  }

  function handleSeek(ratio: number) {
    seekToRatio(ratio, { autoPlay: ratio < END_SCRUB_THRESHOLD });
  }

  function handleDiscard() {
    if (isVoiceActive(previewUrl)) {
      stopVoice();
    }
    onDiscard();
  }

  function handleReRecord() {
    if (isVoiceActive(previewUrl)) {
      stopVoice();
    }
    onReRecord();
  }

  function handleConfirm() {
    if (isVoiceActive(previewUrl)) {
      stopVoice();
    }
    onConfirm(recording);
  }
}
