"use client";

import { cn, formatDuration, useVoicePlayback, type Nullable } from "@/shared/lib";
import { OFFLINE_MESSAGES, useOfflineGate } from "@/shared/offline-ux";
import { Pause, Play } from "lucide-react";
import { toast } from "./sonner";
import { VoiceWaveform } from "./voice-waveform";

export type VoicePlayerProps = {
  className?: string;
  /** The waveform's own box, for a caller that has to cap or stretch it. */
  waveformClassName?: string;
  /** The audio to play. On an optimistic bubble this is the recorder's local blob URL, not a stored object (REQUIREMENTS.md § 9.3.). */
  src: Nullable<string>;
  durationMs: number;
  /** The waveform, `0`–`1` and of a fixed length — `toChatMedia` converts from the column's integer scale. */
  peaks: number[];
  /** Which side of the conversation this bubble is on; the only input that chooses its fill. */
  isMine: boolean;
  /** REQUIREMENTS.md § 16.1. 나에게만 보내기 — a ring rather than a fill swap, since the card already reserves the fixed `h-14` § 8.3.'s estimate depends on and a ring (`box-shadow`) cannot change it. */
  isOnlyMe?: boolean;
  /** REQUIREMENTS.md § 16.1. 조용히 보내기 — the text bubble's own quieter fill and dashed line, since this card already reads off the bubble pair. */
  isSilent?: boolean;
  /** Still uploading. Dims to 60% (`DESIGN.md § 6.5.`) but stays playable, since the local blob is already a source. */
  isPending?: boolean;
  /** When true, disables audio loading/playback and toasts an explanation on click. */
  isOfficeMode?: boolean;
};

/**
 * REQUIREMENTS.md § 9.3. One voice message, played through the shared element.
 *
 * INFO: The component draws its own fill rather than sitting inside a § 6.2. bubble, because `isMine` is the only thing that picks between the two and nothing above it knows the shape a voice row wants. The notch corner still comes from the row, through `className`.
 */
export function VoicePlayer({
  className,
  waveformClassName,
  src,
  durationMs,
  peaks,
  isMine,
  isOnlyMe = false,
  isSilent = false,
  isPending = false,
  isOfficeMode = false,
}: VoicePlayerProps) {
  const effectiveSrc = isOfficeMode ? null : src;
  const { isActive, isPlaying, positionMs, progress, toggle, seekToRatio } = useVoicePlayback(
    effectiveSrc,
    durationMs,
  );
  // INFO: A pending bubble is still playable — REQUIREMENTS.md § 9.3. hands a recording its local blob as `originalUrl`, so the one clip in the app that has a source before it has an object is this one. What is missing is a source, never a landed upload.
  const isInert = effectiveSrc === null;
  // INFO: A stored clip is bytes behind § 9.'s expiring presigned redirect; the local blob the line above describes is already here, so it is one of the two sources this gate leaves alone.
  // WARN: `!isActive` is the other, and it is what keeps this a hint rather than a gate on a capability (`AGENTS.md § 4.2.`). Once the shared element is parked on this clip it holds the bytes, so pause, resume and scrub are local — a reader who walks into a tunnel mid-sentence has to be able to stop it. Only *starting* a clip nothing has fetched needs the network.
  const { isBlocked, blockedProps, guard } = useOfflineGate(
    OFFLINE_MESSAGES.play,
    effectiveSrc !== null && !effectiveSrc.startsWith("blob:") && !isActive,
  );

  return (
    <div
      className={cn(
        // INFO: DESIGN.md § 6.5. `w-55` is the 220px attachment width, so a voice note lines up in the column with a photo, a grid and a file card.
        // INFO: DESIGN.md § 6.5. `h-14` is fixed for the same reason the file card is: REQUIREMENTS.md § 8.3.'s estimate has to be exact for a bubble whose contents it cannot measure, and a waveform has no height of its own to derive one from.
        "flex h-14 w-55 shrink-0 items-center gap-xs rounded-bubble px-sm",
        // INFO: REQUIREMENTS.md § 16.1. 나에게만 보내기 — the same `bubble-*-private` fill swap `MessageRow`'s own text bubble reads, since this card already owns a fill of its own the way an emoticon or a photo does not. Checked ahead of `isMine`, not nested under it — 보관함's own row (`isMine={false}` always) still owns a private answer through the `theirs` half of the pair.
        isOnlyMe
          ? isMine
            ? "bg-bubble-mine-private"
            : "border border-transparent bg-bubble-theirs-private"
          : isSilent
            ? isMine
              ? "bg-bubble-mine-silent outline-1 -outline-offset-1 outline-bubble-silent-line outline-dashed"
              : "border border-dashed border-bubble-silent-line bg-bubble-theirs-silent"
            : isMine
              ? "bg-bubble-mine"
              : "border border-hairline bg-bubble-theirs",
        // INFO: DESIGN.md § 6.5. An optimistic bubble dims rather than spinning.
        isPending && "opacity-60",
        className,
      )}
      role="group"
      // INFO: DESIGN.md § 6.5. dims an optimistic bubble, and a dim reaches nobody using a screen reader — this is the same fact said out loud.
      aria-label={isPending ? "음성 메시지, 전송 중이에요" : "음성 메시지"}
      onClick={() => {
        if (isOfficeMode) {
          toast.info("오피스 모드가 켜져 있어 음성 메시지를 재생할 수 없어요");
        }
      }}
    >
      {/* INFO: DESIGN.md § 3.2., § 6.6. A 36 disc inside a 44 target, exactly as the composer's send button is — the glyph stays the size it should be drawn at and the hit area is padded around it. */}
      <button
        className="group inline-flex size-11 shrink-0 cursor-pointer items-center justify-center rounded-full outline-none focus-visible:ring-2 focus-visible:ring-primary disabled:cursor-not-allowed"
        type="button"
        disabled={isInert}
        aria-label={isPlaying ? "일시정지" : "재생"}
        {...blockedProps}
        onClick={guard(toggle)}
      >
        <span
          className={cn(
            // INFO: DESIGN.md § 4.7.2. The bloom sits on the disc rather than the 44 target, so the swell reads against the bubble around it.
            "inline-flex size-9 press-bloom items-center justify-center rounded-full text-on-primary",
            isInert || isBlocked
              ? "bg-primary-disabled"
              : "bg-primary group-hover:bg-primary-hover group-active:bg-primary-pressed",
          )}
        >
          {/* INFO: DESIGN.md § 4.6. Filled rather than outlined — a 16px lucide triangle at `1.75` on a coloured disc reads as a chevron, and the transport glyph is the one place the outline set has no answer. */}
          {isPlaying ? (
            <Pause className="size-4 fill-current" strokeWidth={1.75} />
          ) : (
            <Play className="size-4 translate-x-px fill-current" strokeWidth={1.75} />
          )}
        </span>
      </button>
      <div className="flex min-w-0 flex-1 flex-col gap-2xs">
        {/* INFO: DESIGN.md § 3.2., § 6.10. Tap-only (`canScrub={false}`) so horizontal swipe-to-reply on the message row stays intact; height is 32 around 24 of drawn waveform inside the fixed `h-14` card. */}
        <VoiceWaveform
          className={waveformClassName}
          peaks={peaks}
          progress={progress}
          durationMs={durationMs}
          isActive={isActive}
          isDisabled={isInert || isBlocked}
          aria-describedby={blockedProps["aria-describedby"]}
          onSeek={seekToRatio}
        />
        {/* INFO: DESIGN.md § 2.1. Elapsed over total, the way the reference app reads it — before playback the total stands alone, so the length of a note is known without committing to it. */}
        <span className="truncate text-chat-time text-chat-meta tabular-nums">
          {isActive
            ? `${formatDuration(positionMs)} / ${formatDuration(durationMs)}`
            : formatDuration(durationMs)}
        </span>
      </div>
    </div>
  );
}
