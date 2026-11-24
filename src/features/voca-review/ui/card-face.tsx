"use client";

import type { VocaCard } from "@/entities/voca";
import {
  cleanSentenceForSpeech,
  cn,
  isCommandKey,
  isValidAudioUrl,
  speakVocaText,
  stopVocaSpeech,
  warmSpeechVoices,
} from "@/shared/lib";
import { VocaAudioButton } from "@/shared/ui";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";

export type CardFaceProps = {
  className?: string;
  contentClassName?: string;
  card: VocaCard;
  side: "front" | "back";
  autoplayAudio?: boolean;
};

/**
 * Parses inline <b>...</b> tags safely without dangerouslySetInnerHTML.
 */
function renderRichText(text: string, boldClassName = "font-bold text-primary"): ReactNode {
  if (!text) {
    return null;
  }

  const parts = text.split(/(<b>[\s\S]*?<\/b>)/gi);
  if (parts.length === 1 && !text.includes("<b>") && !text.includes("</b>")) {
    return text;
  }

  let offset = 0;

  return parts.map((part) => {
    const startOffset = offset;
    offset += part.length;

    if (part.length === 0) {
      return null;
    }

    const match = /^<b>([\s\S]*?)<\/b>$/i.exec(part);
    if (match) {
      return (
        <b key={`bold-${startOffset}`} className={boldClassName}>
          {match[1]}
        </b>
      );
    }
    const cleanPart = part.replace(/<\/?b>/gi, "");
    return <span key={`text-${startOffset}`}>{cleanPart}</span>;
  });
}

/**
 * On the front of the card, displays the sentence with the target word replaced by a blank.
 */
function renderBlankSentence(sentence: string, targetWord: string): ReactNode {
  let normalized = sentence;
  const blankMarker = "__VOCA_BLANK__";
  const hasUnderscores = /(?:<b>)?_{3,}(?:<\/b>)?/i.test(normalized);

  if (hasUnderscores) {
    normalized = normalized.replace(/(?:<b>)?_{3,}(?:<\/b>)?/i, blankMarker);
  } else {
    const escaped = targetWord.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const regex = new RegExp(`(?:<b>)?${escaped}(?:<\\/b>)?`, "gi");
    if (regex.test(normalized)) {
      normalized = normalized.replace(regex, blankMarker);
    } else {
      normalized = `${normalized} ${blankMarker}`;
    }
  }

  const parts = normalized.split(/(__VOCA_BLANK__|<b>[\s\S]*?<\/b>)/gi);
  let offset = 0;

  return parts.map((part) => {
    const startOffset = offset;
    offset += part.length;

    if (part.length === 0) {
      return null;
    }

    if (part === blankMarker) {
      return (
        <span
          key={`blank-${startOffset}`}
          className="mx-1.5 inline-block min-w-[80px] border-b-[2.5px] border-primary align-baseline font-bold text-transparent select-none sm:min-w-[96px]"
          aria-label="빈칸"
        >
          ______
        </span>
      );
    }

    const boldMatch = /^<b>([\s\S]*?)<\/b>$/i.exec(part);
    if (boldMatch) {
      return (
        <b key={`bold-${startOffset}`} className="font-semibold text-ink">
          {boldMatch[1]}
        </b>
      );
    }

    const clean = part.replace(/<\/?b>/gi, "");
    return <span key={`text-${startOffset}`}>{clean}</span>;
  });
}

function isPlaceholderDefinition(definition: string, targetWord: string): boolean {
  const lower = definition.trim().toLowerCase();
  const word = targetWord.trim().toLowerCase();
  return lower === word || lower.startsWith("definition of");
}

function maskTargetWord(text: string, targetWord: string): string {
  if (!text || !targetWord) {
    return text;
  }
  const escaped = targetWord.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return text.replace(new RegExp(`\\b${escaped}\\w*`, "gi"), "____");
}

function formatPos(pos: string): string {
  if (!pos) {
    return "";
  }
  const clean = pos.trim().toLowerCase().replace(/\.$/, "");
  const map: Record<string, string> = {
    n: "NOUN",
    noun: "NOUN",
    v: "VERB",
    verb: "VERB",
    adj: "ADJ",
    adjective: "ADJ",
    adv: "ADV",
    adverb: "ADV",
    prep: "PREP",
    preposition: "PREP",
    conj: "CONJ",
    conjunction: "CONJ",
    pron: "PRON",
    pronoun: "PRON",
    phr: "PHRASE",
    phrase: "PHRASE",
    idiom: "IDIOM",
  };
  return map[clean] ?? clean.toUpperCase();
}

/**
 * On the back of the card, displays the sentence with the target word filled in and highlighted.
 */
function renderFilledSentence(sentence: string, targetWord: string): ReactNode {
  let normalized = sentence;
  const wordMarker = "__VOCA_WORD__";
  const hasUnderscores = /(?:<b>)?_{3,}(?:<\/b>)?/i.test(normalized);

  if (hasUnderscores) {
    normalized = normalized.replace(/(?:<b>)?_{3,}(?:<\/b>)?/i, wordMarker);
  } else {
    const escaped = targetWord.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const regex = new RegExp(`(?:<b>)?${escaped}(?:<\\/b>)?`, "gi");
    if (regex.test(normalized)) {
      normalized = normalized.replace(regex, wordMarker);
    } else {
      normalized = `${normalized} (${wordMarker})`;
    }
  }

  const parts = normalized.split(/(__VOCA_WORD__|<b>[\s\S]*?<\/b>)/gi);
  let offset = 0;

  return parts.map((part) => {
    const startOffset = offset;
    offset += part.length;

    if (part.length === 0) {
      return null;
    }

    if (part === wordMarker) {
      return (
        <b
          key={`word-${startOffset}`}
          className="font-bold text-primary underline decoration-2 underline-offset-4"
        >
          {targetWord}
        </b>
      );
    }

    const boldMatch = /^<b>([\s\S]*?)<\/b>$/i.exec(part);
    if (boldMatch) {
      return (
        <b key={`bold-${startOffset}`} className="font-semibold text-ink">
          {boldMatch[1]}
        </b>
      );
    }

    const clean = part.replace(/<\/?b>/gi, "");
    return <span key={`text-${startOffset}`}>{clean}</span>;
  });
}

export function CardFace({
  className,
  contentClassName,
  card,
  side,
  autoplayAudio = false,
}: CardFaceProps) {
  const [activeTrack, setActiveTrack] = useState<"word" | "sentence" | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const timerRef = useRef<NodeJS.Timeout | null>(null);

  const stopAllAudio = useCallback(() => {
    if (timerRef.current) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    if (audioRef.current) {
      audioRef.current.pause();
      audioRef.current.onended = null;
      audioRef.current.onerror = null;
      audioRef.current.onplay = null;
      audioRef.current.removeAttribute("src");
      audioRef.current.load();
    }
    stopVocaSpeech();
    setActiveTrack(null);
  }, []);

  const playTrack = useCallback(
    (track: "word" | "sentence", onEnd?: () => void) => {
      stopAllAudio();
      setActiveTrack(track);

      const rawAudioUrl = track === "word" ? card.audioUrl : card.sentenceAudioUrl;
      const fallbackText =
        track === "word" ? card.targetWord : cleanSentenceForSpeech(card.sentence, card.targetWord);

      const triggerSpeech = () => {
        if (!fallbackText) {
          setActiveTrack(null);
          onEnd?.();
          return;
        }

        speakVocaText(fallbackText, {
          onStart: () => {
            setActiveTrack(track);
          },
          onEnd: () => {
            setActiveTrack(null);
            onEnd?.();
          },
          onError: () => {
            setActiveTrack(null);
            onEnd?.();
          },
        });
      };

      if (isValidAudioUrl(rawAudioUrl)) {
        if (!audioRef.current && typeof Audio !== "undefined") {
          audioRef.current = new Audio();
        }
        const audio = audioRef.current;
        if (audio) {
          audio.src = rawAudioUrl!;
          audio.onplay = () => {
            setActiveTrack(track);
          };
          audio.onended = () => {
            setActiveTrack(null);
            onEnd?.();
          };
          audio.onerror = () => {
            triggerSpeech();
          };

          const playPromise = audio.play();
          if (playPromise !== undefined) {
            playPromise.catch(() => {
              triggerSpeech();
            });
          }
          return;
        }
      }

      triggerSpeech();
    },
    [card.audioUrl, card.sentenceAudioUrl, card.sentence, card.targetWord, stopAllAudio],
  );

  const playSequence = useCallback(() => {
    playTrack("word", () => {
      timerRef.current = setTimeout(() => {
        playTrack("sentence");
      }, 350);
    });
  }, [playTrack]);

  // Pre-warm speech synthesis voices on mount
  useEffect(() => {
    warmSpeechVoices();
  }, []);

  // Autoplay sequence when flipped to back
  useEffect(() => {
    if (side !== "back" || !autoplayAudio) {
      return;
    }

    playSequence();

    return () => {
      stopAllAudio();
    };
  }, [side, autoplayAudio, playSequence, stopAllAudio]);

  // Keyboard shortcut 'R' to replay sequence on back face
  useEffect(() => {
    if (side !== "back") {
      return;
    }

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.isComposing) {
        return;
      }
      if (e.key.toLowerCase() === "r" && !isCommandKey(e)) {
        e.preventDefault();
        playSequence();
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => {
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [side, playSequence]);

  // Cleanup on unmount
  useEffect(() => {
    return () => {
      stopAllAudio();
      if (audioRef.current) {
        audioRef.current = null;
      }
    };
  }, [stopAllAudio]);

  const handleToggleWord = () => {
    if (activeTrack === "word") {
      stopAllAudio();
    } else {
      playTrack("word");
    }
  };

  const handleToggleSentence = () => {
    if (activeTrack === "sentence") {
      stopAllAudio();
    } else {
      playTrack("sentence");
    }
  };

  if (side === "front") {
    const isPlaceholderDef =
      card.englishDefinition && isPlaceholderDefinition(card.englishDefinition, card.targetWord);
    const sanitizedDefinition =
      card.englishDefinition && !isPlaceholderDef
        ? maskTargetWord(card.englishDefinition, card.targetWord)
        : null;

    return (
      <div
        className={cn(
          "flex min-h-[280px] flex-col justify-center rounded-2xl border border-hairline bg-canvas px-5 py-8 shadow-sm sm:min-h-[340px] sm:rounded-3xl sm:p-10",
          className,
        )}
      >
        <div
          className={cn(
            "flex w-full flex-1 flex-col items-center justify-center space-y-6 py-2 text-center sm:space-y-7 sm:py-4",
            contentClassName,
          )}
        >
          {/* Main Sentence with blank */}
          <div className="w-full text-[21px] leading-[1.65] font-semibold text-balance text-ink sm:text-[25px]">
            {renderBlankSentence(card.sentence, card.targetWord)}
          </div>

          {/* Definition box */}
          {!!sanitizedDefinition && (
            <div className="w-full rounded-2xl bg-surface-soft/80 px-5 py-3.5 text-center sm:rounded-2xl sm:px-7 sm:py-4.5">
              <p className="text-body-md leading-relaxed text-body italic sm:text-body-lg">
                {sanitizedDefinition}
              </p>
            </div>
          )}
        </div>
      </div>
    );
  }

  return (
    <div
      className={cn(
        "flex min-h-[320px] flex-col rounded-2xl border border-hairline bg-canvas px-5 py-8 shadow-sm sm:rounded-3xl sm:p-10",
        className,
      )}
    >
      <div className={cn("space-y-7", contentClassName)}>
        {/* Header: Target word, POS badge + Pronunciation, word audio, Korean meaning */}
        <div className="flex flex-col items-center space-y-3.5 pt-1 text-center">
          <h2 className="text-[30px] font-extrabold tracking-tight text-ink sm:text-[38px]">
            {card.targetWord}
          </h2>

          <div className="flex items-center justify-center gap-2.5">
            <span className="text-white inline-flex items-center justify-center rounded-full bg-ai px-2.5 py-0.5 text-caption font-bold tracking-wider uppercase dark:text-canvas">
              {formatPos(card.pos)}
            </span>
            {!!card.pronunciation && (
              <span className="font-mono text-body-md text-meta sm:text-body-lg">
                {card.pronunciation}
              </span>
            )}
          </div>

          <div className="pt-0.5">
            <VocaAudioButton
              audioUrl={card.audioUrl}
              isPlaying={activeTrack === "word"}
              label={`${card.targetWord} 발음 듣기`}
              size="md"
              variant="play"
              textToSpeak={card.targetWord}
              onTogglePlay={handleToggleWord}
            />
          </div>

          <div className="pt-1 text-[22px] font-bold text-ink sm:text-[26px]">
            {card.koreanMeaning}
          </div>
        </div>

        {/* Divider */}
        <hr className="my-2 w-full border-t border-hairline/80" />

        {/* Filled sentence with sentence audio */}
        <div className="flex w-full flex-col items-center space-y-3.5 text-center">
          <div className="w-full text-body-lg leading-[1.65] font-normal text-balance text-ink sm:text-[19px]">
            {renderFilledSentence(card.sentence, card.targetWord)}
          </div>

          <div className="pt-0.5">
            <VocaAudioButton
              audioUrl={card.sentenceAudioUrl}
              isPlaying={activeTrack === "sentence"}
              label="예문 전체 듣기"
              size="md"
              variant="play"
              textToSpeak={cleanSentenceForSpeech(card.sentence, card.targetWord)}
              onTogglePlay={handleToggleSentence}
            />
          </div>
        </div>

        {/* Section Cards: Confusable, Collocations, Word Family, Examples */}
        <div className="space-y-3.5 pt-2">
          {!!card.confusable && (
            <div className="space-y-1.5 rounded-2xl border border-hairline/80 bg-surface-soft/40 p-4 shadow-2xs sm:p-5">
              <span className="block text-caption font-bold tracking-wider text-ai uppercase">
                Confusable
              </span>
              <div className="text-body-md leading-relaxed text-ink">{card.confusable}</div>
            </div>
          )}

          {!!card.collocations && (
            <div className="space-y-1.5 rounded-2xl border border-hairline/80 bg-surface-soft/40 p-4 shadow-2xs sm:p-5">
              <span className="block text-caption font-bold tracking-wider text-ai uppercase">
                Collocations
              </span>
              <div className="text-body-md leading-relaxed text-ink">{card.collocations}</div>
            </div>
          )}

          {!!card.wordFamily && (
            <div className="space-y-1.5 rounded-2xl border border-hairline/80 bg-surface-soft/40 p-4 shadow-2xs sm:p-5">
              <span className="block text-caption font-bold tracking-wider text-ai uppercase">
                Word Family
              </span>
              <div className="text-body-md leading-relaxed text-ink">{card.wordFamily}</div>
            </div>
          )}

          {!!card.examples && card.examples.length > 0 && (
            <div className="space-y-2.5 rounded-2xl border border-hairline/80 bg-surface-soft/40 p-4 shadow-2xs sm:p-5">
              <span className="block text-caption font-bold tracking-wider text-ai uppercase">
                Examples
              </span>
              <ul className="divide-y divide-hairline/50 text-body-md text-ink sm:text-body-lg">
                {(() => {
                  const seen = new Map<string, number>();

                  return card.examples.slice(0, 3).map((example, idx) => {
                    const count = seen.get(example) ?? 0;
                    seen.set(example, count + 1);

                    return (
                      <li
                        key={`${example}-${count}`}
                        className={cn("leading-relaxed", idx > 0 && "pt-3")}
                      >
                        {renderRichText(example, "font-bold text-primary")}
                      </li>
                    );
                  });
                })()}
              </ul>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
