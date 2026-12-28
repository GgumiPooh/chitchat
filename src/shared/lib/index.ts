export {
  countVisibleWakes,
  isDormant,
  isDormantVisible,
  setDormant,
  subscribeDormancy,
} from "./activity/dormancy";
export {
  getLastNetworkFailedAt,
  getLastNetworkReachedAt,
  markNetworkReached,
  markNetworkUnreachable,
  subscribeNetworkReached,
} from "./activity/network-reachability";
export { hasUnsentWork, holdUnsentWork, useUnsentWork } from "./activity/unsent-work";
export { AssertionError, assert, ensure } from "./assert";
export { useMessageSound, type MessageSoundKind } from "./audio/message-sound";
export {
  declareAudioSession,
  declareRestingAudioSession,
  type AudioSessionType,
} from "./audio/session";
export {
  getSoundLatency,
  playSound,
  stopSound,
  unlockSound,
  useSoundUnlock,
  warmSound,
  type PlaySoundOptions,
  type SoundPriority,
} from "./audio/sound";
export {
  cleanSentenceForSpeech,
  getEnglishVoice,
  isValidAudioUrl,
  speakVocaText,
  stopVocaSpeech,
  warmSpeechVoices,
  type SpeakVocaOptions,
} from "./audio/voca-speech";
export {
  discardVoicePlayer,
  isVoiceActive,
  pauseVoice,
  seekVoice,
  stopVoice,
  toggleVoice,
  useVoicePlayback,
  type SeekVoiceOptions,
  type VoicePlayback,
  type VoiceSnapshot,
} from "./audio/voice-playback";
export { A_GIGABYTE, A_KILOBYTE, A_MEGABYTE, formatSize, formatStorageSize } from "./bytes";
export { cn } from "./class-name";
export {
  MILESTONE_DAY_STEP,
  MILESTONE_HORIZON_DAYS,
  composeEventCardAnnouncement,
  composeEventNotice,
  composeEventNoticeBody,
  findNextMilestone,
  isDayKey,
  listDayKeysBetween,
  listMilestonesInRange,
  type Milestone,
  type MilestoneKind,
  type UpcomingMilestone,
} from "./date/calendar";
export {
  formatMultiDaySpan,
  formatOccurrenceTime,
  formatRelativeDay,
  formatTimeLeft,
  formatUpcomingWhen,
  isForReader,
  isImminent,
  nextTimeLeftChangeAt,
  occursOnDay,
  type TimedOccurrence,
} from "./date/event-time";
export {
  FSRS_ROLLOVER_HOUR,
  Rating as FsrsRating,
  State as FsrsState,
  computeAllNextIntervals,
  computeNextReview,
  formatIntervalString,
  fromFsrsState,
  toFsrsState,
  type RatingIntervalInfo,
  type ReviewComputationResult,
  type SchedulableCard,
  type VocaCardState,
} from "./date/fsrs";
export {
  FALLBACK_HOLIDAYS,
  findHoliday,
  formatHolidayName,
  type Holiday,
  type HolidayEntry,
  type HolidayTable,
} from "./date/holidays";
export { FIXED_OBSERVANCES, findHolidayConsecutiveDays, findObservance } from "./date/observances";
export {
  fromGoogleRecurrence,
  projectRecurrence,
  toGoogleRecurrence,
  type EventRecurrence,
  type ParsedGoogleRecurrence,
  type RecurrenceSpan,
  type RecurringSpan,
} from "./date/recurrence";
export {
  AN_HOUR,
  A_DAY,
  A_MINUTE,
  A_SECOND,
  LOCALE,
  SATURDAY,
  SUNDAY,
  TIME_ZONE,
  TIME_ZONE_OFFSET,
  TIME_ZONE_OFFSET_MS,
  countDays,
  formatDate,
  formatDateWithWeekday,
  formatDuration,
  formatMonthDay,
  formatTime,
  formatYearMonth,
  parseDayKey,
  shiftDayKey,
  shiftMonthKey,
  toDayKey,
  toDayOfMonth,
  toInstant,
  toMonthKey,
  toMonthStart,
  toTimeField,
  toWeekday,
} from "./date/time";
export { warmAnimatedImage } from "./dom/animated-image";
export { isCaretOnFirstLine } from "./dom/caret-line";
export { hasDataTransferFiles, isBrowser, isEditableElement } from "./dom/environment";
export { focusWithoutPan, takeFocusWithoutPan } from "./dom/keyboard-focus";
export { revealWithin } from "./dom/reveal-within";
export {
  MEDIA_MORPH_NAME,
  MEDIA_VIEWER_NAME,
  endMediaMorph,
  startMediaMorph,
  whenMediaMorphSettled,
} from "./dom/view-transition";
export { buildFadeMask, type FadeMaskOptions } from "./fade-mask";
export {
  clearAppRouteTracker,
  getPreviousAppRoute,
  useAppRouteTracker,
} from "./hooks/use-app-route-tracker";
export { useBfcacheRestore } from "./hooks/use-bfcache-restore";
export { useDocumentBackground } from "./hooks/use-document-background";
export { useDoubleTap, type DoubleTapOptions } from "./hooks/use-double-tap";
export { useHydrated } from "./hooks/use-hydrated";
export { useInertialStrip, type InertialStripOptions } from "./hooks/use-inertial-strip";
export { useIsCoarsePointer, useIsFinePointer } from "./hooks/use-is-coarse-pointer";
export { useIsDesktop } from "./hooks/use-is-desktop";
export { isIos, useIsIos } from "./hooks/use-is-ios";
export { useIsOffline } from "./hooks/use-is-offline";
export { isStandalone, useIsStandalone } from "./hooks/use-is-standalone";
export {
  KEYBOARD_OVERLAID_ATTRIBUTE,
  MIN_KEYBOARD_HEIGHT,
  RESUME_STAGGER_DELAYS,
  VIEWPORT_QUIET_WINDOW,
  useIsViewportSettling,
  useIsVirtualKeyboardOpen,
} from "./hooks/use-is-virtual-keyboard-open";
export { useIsomorphicLayoutEffect } from "./hooks/use-isomorphic-layout-effect";
export { holdAwake, isBusy, openFilePicker, useKeepAwake } from "./hooks/use-keep-awake";
export {
  LONG_PRESS_TARGET_CLASS,
  useLongPress,
  type LongPressOptions,
  type LongPressPoint,
} from "./hooks/use-long-press";
export { OPEN_OVERLAY_SELECTOR, useModalOverlay } from "./hooks/use-modal-overlay";
export { OFFICE_MODE_STORAGE_KEY, getIsOfficeMode, useOfficeMode } from "./hooks/use-office-mode";
export { usePendingTab, type PendingTab } from "./hooks/use-pending-tab";
export {
  DOUBLE_TAP_ZOOM_SCALE,
  MAX_ZOOM_SCALE,
  MIN_ZOOM_SCALE,
  distanceBetween,
  usePinchZoom,
} from "./hooks/use-pinch-zoom";
export { usePinnedDocument } from "./hooks/use-pinned-document";
export { useRovingTabIndex, type RovingTabIndexOptions } from "./hooks/use-roving-tab-index";
export { useScrollFade } from "./hooks/use-scroll-fade";
export { useSettledCommit, type SettledCommitOptions } from "./hooks/use-settled-commit";
export { useSheetDrag, type SheetSize, type UseSheetDragOptions } from "./hooks/use-sheet-drag";
export {
  SIDE_PANEL_ANIMATING_ATTRIBUTE,
  isSidePanelAnimating,
  onSidePanelSettled,
  useSidePanel,
} from "./hooks/use-side-panel";
export {
  useSnapTrack,
  type SnapTrackProps,
  type UseSnapTrackOptions,
} from "./hooks/use-snap-track";
export { useSortableSensors } from "./hooks/use-sortable-sensors";
export {
  EMOTICON_PLAYBACK_HOLD,
  useSyncedEmoticonPlayback,
  type SyncedEmoticonPlaybackOptions,
  type SyncedEmoticonPlaybackPhase,
} from "./hooks/use-synced-emoticon-playback";
export {
  MINI_ANIMATION_LOOP_INTERVAL,
  toPreviousReplaySrc,
  toReplaySrc,
  useViewportReplay,
} from "./hooks/use-viewport-replay";
export {
  createClientEcdhHandshake,
  decryptWithCryptoKey,
  encryptWithCryptoKey,
  fromBase64Url,
  importAesGcmKey,
  toBase64Url,
  type ClientEcdhHandshake,
} from "./identity/aes-gcm";
export {
  SNOWFLAKE_EPOCH,
  SNOWFLAKE_PATTERN,
  SNOWFLAKE_TIME_SHIFT,
  compareId,
  idBefore,
  idFloorBefore,
  idToDate,
  isSnowflake,
  maxId,
  toId,
  type EmoticonFavoriteId,
  type EmoticonItemId,
  type EmoticonPackId,
  type EventId,
  type MediaId,
  type MessageId,
  type NewsArticleId,
  type PushSubscriptionId,
  type SessionId,
  type SnowflakeId,
  type StorageObjectId,
  type TimeLetterId,
  type UserId,
  type VocaCardId,
  type VocaReviewId,
} from "./identity/id";
export { randomId } from "./identity/random";
export {
  ENCRYPTED_HEADER,
  ENCRYPTED_META_HEADER,
  clearClientSessionKey,
  clearPinnedServerPublicKey,
  computeTextSha256,
  decryptClientText,
  encryptClientText,
  getCalibratedNow,
  getClientSessionCryptoKey,
  getStoredSessionKeyString,
  hasStoredSessionKey,
  isDevicePinLockEnabled,
  pinServerPublicKey,
  setClientSessionKey,
  setDevicePinLockEnabled,
  setServerTimeOffset,
  subscribeSessionKey,
  verifyPinnedServerPublicKey,
} from "./identity/session-key-store";
export { useDecryptedServerPayload, useHasSessionKey } from "./identity/use-session-key";
export { GESTURE_SLOP } from "./input/gesture";
export {
  isAltKey,
  isBareKey,
  isCommandKey,
  isCtrlKey,
  isDigitKey,
  isLetterKey,
  isMenuKey,
  isShiftKey,
  toAltKeyLabel,
  toCommandKeyLabel,
  toGoToNewestKeyLabel,
  toMenuKeyLabel,
  toShiftKeyLabel,
  type CommandKeyLabel,
} from "./input/keyboard";
export type { Maybe, Nullable, Optional } from "./nullish";
export { runWhenIdle } from "./run/idle";
export { mapPooled, type PoolOptions } from "./run/pool";
export { safelyGet, safelyGetAsync, safelyRun, safelyRunAsync } from "./run/safely";
export {
  cleanseEventMemo,
  formatExternalAuthorTag,
  isGoogleSettingsBoilerplate,
  parseEventMemo,
  type ParsedEventMemo,
} from "./text/event-memo";
export {
  measureFontFamily,
  measureLineHeight,
  warmLineHeights,
  type LineProbe,
} from "./text/line-height";
export { findQueryIndex, splitTextByQuery, type QuerySegment } from "./text/query-match";
export { stripMarkdown } from "./text/strip-markdown";
export {
  countInlineLines,
  countTextLines,
  measureInlineLines,
  type FontSpec,
  type InlineLineStats,
  type InlineRun,
} from "./text/text-layout";
export { toSearchExcerpt } from "./text/to-search-excerpt";
export {
  findFirstUrl,
  isHttpUrl,
  splitTextByUrls,
  withoutFragment,
  type TextSegment,
} from "./text/url";
