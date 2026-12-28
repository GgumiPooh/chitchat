"use client";

import {
  MAX_VOICE_DURATION,
  MIN_VOICE_DURATION,
  VOICE_LEVEL_WINDOW,
  VOICE_SAMPLE_INTERVAL,
  pickVoiceRecordingMime,
  toStoredVoiceMime,
  toWaveformPeaks,
} from "@/shared/config";
import {
  A_MINUTE,
  A_SECOND,
  declareAudioSession,
  declareRestingAudioSession,
  discardVoicePlayer,
  useKeepAwake,
  type Nullable,
} from "@/shared/lib";
import { toast } from "@/shared/ui";
import { useCallback, useEffect, useRef, useState } from "react";

/**
 * A finished recording, before it becomes a `MediaDraft` (REQUIREMENTS.md § 9.3.).
 *
 * INFO: Its own type rather than a draft outright — a draft's shape belongs to
 * `entities/media` and to the § 9. upload, while this is what the microphone
 * produced.
 */
export type VoiceRecording = {
  file: File;
  /** The stored base type, codecs parameter already stripped (`toStoredVoiceMime`). */
  mime: string;
  durationMs: number;
  /** REQUIREMENTS.md § 9.3. `VOICE_WAVEFORM_PEAKS` integers, extracted while recording. */
  peaks: number[];
};

export type VoiceRecorderState = "idle" | "requesting" | "recording" | "finalizing";

export type UseVoiceRecorderParams = {
  onDone: (recording: VoiceRecording) => void;
  /** Fired when recording ends without a usable clip: explicit cancel, mis-tap under `MIN_VOICE_DURATION`, or microphone refusal. */
  onCancel?: () => void;
};

type RecordingSession = {
  recorder: MediaRecorder;
  stream: MediaStream;
  audio: AudioContext;
  timer: ReturnType<typeof setInterval>;
};

// INFO: The analyser here is a level meter and nothing else, so the smallest window the spec allows is the one that follows speech most closely.
const FFT_SIZE = 256;

// WARN: Three strings, because the recorder refuses for three different reasons. One shared 녹음하지 못했어요 leaves the user whose permission is off with nothing to act on.
const REFUSALS = {
  unsupported: "이 기기에서는 녹음할 수 없어요",
  denied: "마이크 권한이 필요해요",
  failed: "녹음하지 못했어요",
} as const;

/**
 * The microphone behind a voice message (REQUIREMENTS.md § 9.3.).
 *
 * WARN: `start` must be called synchronously inside a user gesture. `getUserMedia`
 * is gated on a transient activation, and iOS additionally refuses to hand over an
 * input stream from a call stack no tap covers.
 */
export function useVoiceRecorder({ onDone, onCancel }: UseVoiceRecorderParams) {
  const [state, setState] = useState<VoiceRecorderState>("idle");
  // INFO: Committed at whole seconds only. The sample loop runs every `VOICE_SAMPLE_INTERVAL`, and re-rendering to redraw a clock that changes once a second is the § 8.3. cost `useSendMessage` avoids the same way for upload progress.
  const [elapsedSeconds, setElapsedSeconds] = useState(0);
  // INFO: The live level meter — the last `VOICE_LEVEL_WINDOW` amplitudes, `0`–`1` each. A window rather than the whole recording, so the array React re-renders on cannot grow with the clip.
  const [levels, setLevels] = useState<number[]>([]);
  const sessionRef = useRef<Nullable<RecordingSession>>(null);
  // WARN: A ref, not state. It is read inside `MediaRecorder`'s `onstop`, which runs a tick after the call that set it — a state flag would still be the value that closure captured.
  const isCancelledRef = useRef(false);
  // WARN: Distinct from `isCancelledRef`, which only reaches a recorder that exists. This one covers the window before one does, while `getUserMedia` is still pending.
  const isAbandonedRef = useRef(false);
  // WARN: `sessionRef` cannot stand in for this — it is assigned only after the `await`, so the whole permission window reads as "nothing running" to a second `start`.
  const isRequestingRef = useRef(false);
  // INFO: Distinguishes an explicit cancel from component unmount (including StrictMode's synthetic teardown), so unmount never invokes `onCancel`.
  const isMountedRef = useRef(true);
  // INFO: Guards the async `toMeasuredDurationMs` decode against a cancel, unmount, or immediate re-record landing before it resolves.
  const sessionTokenRef = useRef(0);
  const onDoneRef = useRef(onDone);
  const onCancelRef = useRef(onCancel);

  // INFO: REQUIREMENTS.md § 8.4.1. Recording is hands-off and `MAX_VOICE_DURATION` is twice the idle allowance, so without this the 절전 모드 overlay lands over a clip still being recorded and takes the stop control with it.
  useKeepAwake(state !== "idle");

  // INFO: Read through a ref, so a caller passing a fresh closure every render cannot rebuild the callbacks the running session was opened with.
  useEffect(() => {
    onDoneRef.current = onDone;
  }, [onDone]);

  useEffect(() => {
    onCancelRef.current = onCancel;
  }, [onCancel]);

  const release = useCallback(() => {
    const session = sessionRef.current;

    sessionRef.current = null;

    if (session) {
      closeSession(session);
    }
  }, []);

  // WARN: Releasing the tracks is not tidiness. A live `MediaStreamTrack` keeps the OS recording indicator up, and on iOS it holds the audio session away from everything else on the phone.
  useEffect(() => {
    isMountedRef.current = true;

    return () => {
      isMountedRef.current = false;
      // WARN: The unmount can land while the permission prompt is still up, and `release` has nothing to release then — the flag is what the pending request reads when it finally answers.
      isAbandonedRef.current = true;
      sessionTokenRef.current += 1;
      release();
    };
  }, [release]);

  /** Ends the recording and hands it to `onDone`, unless it is too short to be one. */
  const stop = useCallback(() => {
    isCancelledRef.current = false;
    // WARN: 완료 abandons the request too when it lands during `requesting`. There is no recorder to stop yet, and without this a permission granted afterwards opens the microphone because the user pressed the control that means "finish".
    isAbandonedRef.current = true;
    // WARN: Cleared here rather than in `onstop`, which is a queued task. The 50ms sample tick can fire in between, re-toast the cap and call `stop()` on a recorder already `inactive`, which throws `InvalidStateError` out of the interval.
    clearSampling(sessionRef.current);

    if (sessionRef.current) {
      sessionRef.current.recorder.stop();
      return;
    }

    // INFO: Stopping before the microphone opens abandons the pending request and closes the bar cleanly.
    setState("idle");
    setLevels([]);
    if (isMountedRef.current) {
      onCancelRef.current?.();
    }
  }, []);

  /** Ends the recording and throws it away. */
  const cancel = useCallback(() => {
    isCancelledRef.current = true;
    isAbandonedRef.current = true;
    sessionTokenRef.current += 1;
    clearSampling(sessionRef.current);

    if (sessionRef.current) {
      sessionRef.current.recorder.stop();
      return;
    }

    setState("idle");
    setLevels([]);
  }, []);

  const handleSample = useCallback(
    (amplitude: number, elapsedMs: number) => {
      setLevels((previous) => [...previous, amplitude].slice(-VOICE_LEVEL_WINDOW));
      setElapsedSeconds(Math.floor(elapsedMs / A_SECOND));

      // INFO: REQUIREMENTS.md § 9.3. The cap stops the recording rather than discarding it — what was said is kept for review, which is the opposite of losing two minutes to a limit nobody was watching.
      if (elapsedMs >= MAX_VOICE_DURATION) {
        toast.info(`최대 ${MAX_VOICE_DURATION / A_MINUTE}분까지 녹음할 수 있어요`);
        stop();
      }
    },
    [stop],
  );

  const handleFinish = useCallback(
    (chunks: Blob[], mime: string, amplitudes: number[], durationMs: number) => {
      const wasCancelled = isCancelledRef.current;
      const token = sessionTokenRef.current;

      release();
      setLevels([]);

      if (wasCancelled) {
        setState("idle");
        if (isMountedRef.current) {
          onCancelRef.current?.();
        }

        return;
      }

      // INFO: § 9.3. A press released immediately is a mis-tap and is dropped silently — a toast there scolds the user for a gesture they had already abandoned.
      if (chunks.length === 0 || durationMs < MIN_VOICE_DURATION) {
        setState("idle");
        if (isMountedRef.current) {
          onCancelRef.current?.();
        }

        return;
      }

      // INFO: Held in `finalizing` until duration decode settles, so callers never mistake the async gap for a cancelled or refused recording.
      setState("finalizing");

      const storedMime = toStoredVoiceMime(mime);
      const blob = new Blob(chunks, { type: storedMime });

      void toMeasuredDurationMs(blob).then((measuredMs) => {
        if (!isMountedRef.current || token !== sessionTokenRef.current || isCancelledRef.current) {
          return;
        }

        setState("idle");
        onDoneRef.current({
          // INFO: R2 keys carry no name and a voice row stores no `filename` (§ 9.3.), so this one never leaves the browser — it exists because `File` requires one and the § 9. upload reads `size` off it.
          file: new File([blob], "voice", { type: storedMime }),
          mime: storedMime,
          durationMs: measuredMs ?? durationMs,
          peaks: toWaveformPeaks(amplitudes),
        });
      });
    },
    [release],
  );

  /** Whether the microphone was actually asked for — `false` is a refusal that never reached `requesting`. */
  const start = useCallback(async (): Promise<boolean> => {
    // WARN: Ahead of the guard below, and that order is what makes StrictMode's setup → cleanup → setup survivable — the teardown abandons the request the second setup then rejoins, and a flag left set closes the microphone the bar had just opened.
    isAbandonedRef.current = false;

    // WARN: The pending request counts, not just an open session. Without it a second `start` inside the permission window opened a stream `sessionRef` then forgot, whose sample loop went on writing `elapsedSeconds` off its own `startedAt` — the clock flickering between two times, over a microphone nothing was left to close.
    if (sessionRef.current || isRequestingRef.current) {
      return true;
    }

    const mime = pickVoiceRecordingMime();

    // WARN: This refusal never enters `requesting`, so nothing downstream can read it off `state` — it is reported through the return value, or the bar stands there over a clock that will never move.
    if (!mime || !navigator.mediaDevices?.getUserMedia) {
      toast.error(REFUSALS.unsupported);

      return false;
    }

    sessionTokenRef.current += 1;
    // INFO: Silence any playing chat bubble or preview clip immediately before moving the page audio session to capture.
    discardVoicePlayer();
    setState("requesting");

    let stream: Nullable<MediaStream> = null;
    let audio: Nullable<AudioContext> = null;

    try {
      // WARN: Raised inside the `try`, so the `finally` below is what always lowers it. Set outside, a throw from the line under it would latch the guard and refuse every later 녹음 for the life of the bar.
      isRequestingRef.current = true;
      // WARN: Minted before the `await`, inside the gesture. WebKit starts an `AudioContext` constructed off a gesture stack `suspended`, and a suspended graph renders nothing through the analyser — every sample reads as silence and the stored waveform is a flat line under audible speech.
      // INFO: Inside the `try` because the constructor is a refusal like any other — WebKit throws once a page holds too many un-closed contexts, and `REFUSALS.failed` is what that means to the user.
      audio = new AudioContext();
      // WARN: REQUIREMENTS.md § 13.6. declared the page's session `transient`, which is a *playback* category — capture has to move it and put it back, or the microphone runs under a session sized for a two-second emoticon ping.
      declareAudioSession("play-and-record");
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });

      // WARN: The prompt outlives the bar. A 취소 or an unmount during `requesting` finds no recorder to stop, so a permission granted afterwards would open the microphone with no UI left to close it — and `start`'s own guard would then refuse every later attempt until a reload.
      if (isAbandonedRef.current) {
        stream.getTracks().forEach((track) => track.stop());
        void audio.close().catch(() => undefined);
        leaveCapture();
        setState("idle");

        return true;
      }

      // INFO: Belt to the line above — an engine that suspended it anyway resumes here, where the permission has just been granted.
      void audio.resume().catch(() => undefined);
      sessionRef.current = openSession(stream, audio, mime, handleSample, handleFinish);
      isCancelledRef.current = false;
      setElapsedSeconds(0);
      setLevels([]);
      setState("recording");
    } catch (error) {
      stream?.getTracks().forEach((track) => track.stop());
      void audio?.close().catch(() => undefined);
      leaveCapture();
      setState("idle");
      toast.error(toRefusal(error));

      if (isMountedRef.current) {
        onCancelRef.current?.();
      }
    } finally {
      isRequestingRef.current = false;
    }

    return true;
  }, [handleFinish, handleSample]);

  return { state, elapsedMs: elapsedSeconds * A_SECOND, levels, start, stop, cancel };
}

/**
 * WARN: The duration handed to `onFinish` is wall-clock and runs long by the
 * recorder's start-up and stop-flush latency — `MediaRecorder` writes no length
 * header into either container for a reader to consult instead. `handleFinish`
 * decodes the finished blob for the exact figure and keeps this one as its fallback.
 */
function openSession(
  stream: MediaStream,
  audio: AudioContext,
  mime: string,
  onSample: (amplitude: number, elapsedMs: number) => void,
  onFinish: (chunks: Blob[], mime: string, amplitudes: number[], durationMs: number) => void,
): RecordingSession {
  const recorder = new MediaRecorder(stream, { mimeType: mime });
  const analyser = audio.createAnalyser();
  const samples = new Uint8Array(FFT_SIZE);
  const amplitudes: number[] = [];
  const chunks: Blob[] = [];
  const startedAt = Date.now();

  analyser.fftSize = FFT_SIZE;
  audio.createMediaStreamSource(stream).connect(analyser);

  const timer = setInterval(() => {
    // WARN: Time domain, not frequency. `getByteFrequencyData` answers a spectrum, whose bins say nothing about how loud the moment was — a waveform is amplitude over time.
    analyser.getByteTimeDomainData(samples);

    const amplitude = toAmplitude(samples);

    amplitudes.push(amplitude);
    onSample(amplitude, Date.now() - startedAt);
  }, VOICE_SAMPLE_INTERVAL);

  recorder.ondataavailable = (event) => {
    if (event.data.size > 0) {
      chunks.push(event.data);
    }
  };

  recorder.onstop = () => onFinish(chunks, mime, amplitudes, Date.now() - startedAt);
  recorder.start();

  return { recorder, stream, audio, timer };
}

// INFO: Idempotent — `clearInterval` on an already-cleared handle is a no-op, so `stop`, `cancel` and `closeSession` may each reach it.
function clearSampling(session: Nullable<RecordingSession>): void {
  if (session) {
    clearInterval(session.timer);
  }
}

function closeSession({ stream, audio, timer }: RecordingSession): void {
  clearInterval(timer);
  stream.getTracks().forEach((track) => track.stop());
  void audio.close().catch(() => undefined);
  leaveCapture();
}

/**
 * Every way out of `play-and-record`, so a fourth exit path cannot restore half of it.
 *
 * WARN: REQUIREMENTS.md § 5.3. The discard is not tidiness — `declareRestingAudioSession` moves the **page** back, while WebKit has already fixed the voice player's own category from its first playback, so an element minted before this capture goes on minting a Now Playing entry under `play-and-record` until it is replaced.
 */
function leaveCapture(): void {
  declareRestingAudioSession();
  discardVoicePlayer();
}

// INFO: The context renders nothing — decode only — so the rate just has to be one every engine's constructor accepts.
const DECODE_SAMPLE_RATE = 44_100;

// INFO: § 9.3. The exact length of what was recorded, where the wall-clock figure runs long (`openSession`) — offline, so § 13.6.'s page-wide audio session is untouched. `null` hands the caller back to that fallback.
async function toMeasuredDurationMs(blob: Blob): Promise<Nullable<number>> {
  try {
    const context = new OfflineAudioContext(1, 1, DECODE_SAMPLE_RATE);
    const buffer = await context.decodeAudioData(await blob.arrayBuffer());
    const measuredMs = Math.round(buffer.duration * A_SECOND);

    return measuredMs > 0 ? measuredMs : null;
  } catch {
    return null;
  }
}

// INFO: RMS rather than the largest sample. One clipped sample paints a full-height bar over a frame of nothing; the root mean square is the window's energy, which is what a listener would call loudness.
function toAmplitude(samples: Uint8Array): number {
  let total = 0;

  for (const sample of samples) {
    // INFO: `getByteTimeDomainData` centres silence on 128, so the deviation from it is the signal.
    const deviation = (sample - 128) / 128;

    total += deviation * deviation;
  }

  return Math.sqrt(total / samples.length);
}

/**
 * INFO: The outcomes are told apart by `DOMException.name`, which is the only thing
 * `getUserMedia` guarantees about a rejection — the message beside it is engine
 * copy and is never shown.
 */
function toRefusal(error: unknown): string {
  const name = error instanceof DOMException ? error.name : "";

  if (name === "NotAllowedError" || name === "SecurityError") {
    return REFUSALS.denied;
  }

  return name === "NotFoundError" ? REFUSALS.unsupported : REFUSALS.failed;
}
