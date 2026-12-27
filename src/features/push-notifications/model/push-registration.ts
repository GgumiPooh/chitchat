import type { PushSubscriptionInput } from "@/entities/push-subscription";
import {
  IS_DEV,
  PUSH_INTENT_COOKIE_NAME,
  SERVICE_WORKER_PATH,
  SERVICE_WORKER_VERSION,
  VAPID_PUBLIC_KEY,
} from "@/shared/config";
import {
  A_MINUTE,
  A_SECOND,
  getIsOfficeMode,
  isDormant,
  safelyGetAsync,
  safelyRunAsync,
  type Optional,
} from "@/shared/lib";
import { deleteSubscription } from "../api/delete-subscription";
import { reportPushDiagnostic } from "../api/report-push-diagnostic";
import { saveSubscription } from "../api/save-subscription";
import {
  updateSubscriptionPreview,
  updateSubscriptionSound,
} from "../api/update-subscription-sound";

/** `blocked` is terminal from inside the page — only the browser's own site settings can undo it. */
export type PushStatus = "unsupported" | "blocked" | "off" | "on";

/**
 * What the Settings rows read: the toggle's state and this installation's 알림 소리
 * and 알림 내용 표시 (`REQUIREMENTS.md § 16.1.`), which only the server holds.
 */
export type PushState = {
  status: PushStatus;
  soundEnabled: boolean;
  previewEnabled: boolean;
};

// INFO: REQUIREMENTS.md § 16.1. The column defaults, and what a device with no row of its own reports — 알림 소리 and 알림 내용 표시 are only actionable once one exists.
const DEFAULT_SOUND_ENABLED = true;
const DEFAULT_PREVIEW_ENABLED = false;

// INFO: REQUIREMENTS.md § 16.1. WebKit's silent-push window, and the minimum age it lets a persistent notification be closed at (bug 309940) — a younger banner is the platform's, not ours to clear.
const BANNER_SETTLE_WINDOW = 30 * A_SECOND;

// INFO: REQUIREMENTS.md § 16.1. Upper bound for waiting on `sw.js` activation during push setup so a broken worker state cannot leave the toggle busy indefinitely.
const WORKER_ACTIVATION_TIMEOUT = 15 * A_SECOND;

/**
 * REQUIREMENTS.md § 16.1. iOS exposes `PushManager` only to a home-screen PWA, so
 * a Safari tab lands on `unsupported` here without any user-agent sniffing.
 */
export function isPushSupported(): boolean {
  return (
    VAPID_PUBLIC_KEY !== "" &&
    "serviceWorker" in navigator &&
    "PushManager" in window &&
    "Notification" in window
  );
}

/**
 * Registers the push-only worker and reports what the browser currently holds.
 *
 * INFO: The subscription is re-saved on every launch (§ 16.1.). Endpoints rotate,
 * deleting the app from the home screen destroys the subscription without telling
 * the server, and a `410` prune on the send path can retire a row the browser
 * still believes in — this is the only thing that reconciles all three.
 */
export async function syncPushSubscription(): Promise<PushState> {
  if (!isPushSupported()) {
    return offState("unsupported");
  }
  if (Notification.permission === "denied") {
    return offState("blocked");
  }

  const subscription = await safelyGetAsync(async () => {
    const registration = await getActivePushRegistration();

    return registration.pushManager.getSubscription();
  });

  if (!subscription) {
    // INFO: REQUIREMENTS.md § 16.1. Gated on the server-set intent cookie, not on the last `PushState` — that one records sync results, and a sync that failed to save had been closing this gate for good.
    if (Notification.permission === "granted" && hasPushIntent()) {
      const resubscribed = await safelyGetAsync(subscribeToPush);

      if (resubscribed) {
        return resubscribed;
      }
    }

    return offState("off");
  }

  // INFO: A subscription the server does not hold delivers nothing, so a failed save reports `off` rather than a switch that lies — turning it back on re-saves the same subscription.
  const saved = await safelyGetAsync(() => saveSubscription(toSubscriptionInput(subscription)));

  return saved
    ? {
        status: "on",
        soundEnabled: saved.soundEnabled,
        previewEnabled: saved.previewEnabled,
      }
    : offState("off");
}

/**
 * Clears the banners this origin has already delivered (REQUIREMENTS.md § 16.1.).
 *
 * INFO: § 16.1. shows a banner on every push, the ones a visible window received included, and the OS keeps each one until it is dismissed by hand — so a reader who catches up in the app still finds them waiting in Notification Center.
 *
 * WARN: Called from the page, and only on entering it. § 16.1. is explicit that closing a banner from inside the worker's `push` event reads to WebKit as never having shown one, which is what costs the subscription.
 *
 * WARN: Unfiltered rather than by `sw.js`'s tag (§ 16.1.) — the tag lives in the worker alone, and a mirrored copy here would be a second source of truth nothing checks. A registration is per-origin, so everything it holds is ours anyway.
 */
export async function dismissDeliveredNotifications(): Promise<void> {
  // INFO: Looser than `isPushSupported` on purpose — clearing a banner needs neither `PushManager` nor the VAPID key, and a device whose subscription has since been retired is still holding the banners it was sent.
  if (!("serviceWorker" in navigator)) {
    return;
  }

  await safelyRunAsync(async () => {
    // WARN: `getRegistration`, never `registerPushWorker` — a browser holding no banners has none to clear, and installing § 16.'s worker as a side effect of a sweep would start caching for a user who never subscribed.
    const registration = await navigator.serviceWorker.getRegistration();
    const delivered = await registration?.getNotifications();
    const settledBefore = Date.now() - BANNER_SETTLE_WINDOW;

    delivered
      ?.filter((notification) => readShownAt(notification) <= settledBefore)
      .forEach((notification) => notification.close());
  });
}

// INFO: REQUIREMENTS.md § 16.1. `Notification.timestamp` is in the spec and every engine, but not yet in `lib.dom`; an absent or unparseable timestamp is treated as recent (never <= settledBefore), avoiding a premature close that triggers WebKit's silent-push penalty.
function readShownAt(notification: Notification): number {
  const timestamp = (notification as Notification & { timestamp?: number }).timestamp;

  return typeof timestamp === "number" && !Number.isNaN(timestamp) && timestamp > 0
    ? timestamp
    : Number.POSITIVE_INFINITY;
}

let lastPushDiagnostic: Optional<string>;

export function getLastPushDiagnostic(): Optional<string> {
  return lastPushDiagnostic;
}

/** WARN: Must be called from inside a user gesture — every browser drops a permission prompt that is not. */
export async function subscribeToPush(): Promise<PushState> {
  lastPushDiagnostic = undefined;
  const startedAt = Date.now();
  const permissionBefore = typeof Notification !== "undefined" ? Notification.permission : "absent";
  let step = "permission";
  let requestResult: Optional<string>;
  let registration: Optional<ServiceWorkerRegistration>;
  let hasExistingSubscription: Optional<boolean>;

  try {
    const permission = await Notification.requestPermission();
    requestResult = permission;

    if (permission !== "granted") {
      // INFO: REQUIREMENTS.md § 16.1. WebKit resolves `"denied"` without prompting (leaving `Notification.permission === "default"`) when transient activation is missing, so only report `blocked` when the OS permission is actually denied.
      const nextStatus = Notification.permission === "denied" ? "blocked" : "off";

      recordPushDiagnostic({
        step,
        startedAt,
        permissionBefore,
        requestResult,
      });

      return offState(nextStatus);
    }

    step = "sw_activate";
    registration = await getActivePushRegistration();

    step = "subscribe";
    const applicationServerKey = toApplicationServerKey(VAPID_PUBLIC_KEY);
    hasExistingSubscription = Boolean(
      await registration.pushManager.getSubscription().catch(() => null),
    );
    const subscription = await ensurePushSubscription(registration, applicationServerKey);

    step = "save";
    const saved = await saveSubscription(toSubscriptionInput(subscription));

    let soundEnabled = saved.soundEnabled;
    let previewEnabled = saved.previewEnabled;

    // INFO: REQUIREMENTS.md § 12. Subscribing to push under Office Mode strictly enforces mute and preview privacy.
    if (getIsOfficeMode()) {
      step = "office_mode";
      if (soundEnabled) {
        await updateSubscriptionSound(subscription.endpoint, false);
        soundEnabled = false;
      }
      if (previewEnabled) {
        await updateSubscriptionPreview(subscription.endpoint, false);
        previewEnabled = false;
      }
    }

    // WARN: REQUIREMENTS.md § 16.1. The launch upsert preserves 알림 소리 and 알림 내용 표시, but 알림 off deletes the row and mints a new endpoint — so off-then-on lands on the column defaults, and this reports them rather than the values the deleted row held.
    return {
      status: "on",
      soundEnabled,
      previewEnabled,
    };
  } catch (error) {
    recordPushDiagnostic({
      step,
      startedAt,
      permissionBefore,
      requestResult,
      registration,
      hasExistingSubscription,
      error,
    });

    throw error;
  }
}

function recordPushDiagnostic(params: {
  step: string;
  startedAt: number;
  permissionBefore: string;
  requestResult?: string;
  registration?: ServiceWorkerRegistration;
  hasExistingSubscription?: boolean;
  error?: unknown;
}): void {
  try {
    const payload = buildPushDiagnostic(params);
    const errPart = payload.errorName
      ? `${payload.errorName}: ${payload.errorMessage ?? ""}`
      : `req=${payload.requestResult ?? "none"}`;

    lastPushDiagnostic = `${payload.step} | ${errPart} | perm=${payload.permissionBefore}->${payload.permissionAfter} | ${payload.swState}`;
    reportPushDiagnostic(payload);
  } catch {
    lastPushDiagnostic = `${params.step} | diag-failed`;
  }
}

function buildPushDiagnostic({
  step,
  startedAt,
  permissionBefore,
  requestResult,
  registration,
  hasExistingSubscription,
  error,
}: {
  step: string;
  startedAt: number;
  permissionBefore: string;
  requestResult?: string;
  registration?: ServiceWorkerRegistration;
  hasExistingSubscription?: boolean;
  error?: unknown;
}) {
  const worker = registration?.active ?? registration?.waiting ?? registration?.installing;
  const swState = registration
    ? `a:${registration.active?.state ?? "none"},w:${registration.waiting?.state ?? "none"},i:${registration.installing?.state ?? "none"}`
    : "no-registration";
  const errorName =
    error instanceof DOMException || error instanceof Error
      ? String(error.name ?? "Error").slice(0, 128)
      : error !== undefined
        ? typeof error
        : undefined;
  const errorMessage =
    error instanceof DOMException || error instanceof Error
      ? String(error.message ?? "").slice(0, 500)
      : error !== undefined
        ? String(error).slice(0, 500)
        : undefined;

  return {
    step,
    errorName,
    errorMessage,
    permissionBefore,
    permissionAfter: typeof Notification !== "undefined" ? Notification.permission : "absent",
    requestResult,
    swState,
    swScriptUrl: worker?.scriptURL?.slice(0, 256),
    hasController:
      "serviceWorker" in navigator ? Boolean(navigator.serviceWorker.controller) : false,
    standalone:
      (navigator as Navigator & { standalone?: boolean }).standalone === true ||
      window.matchMedia("(display-mode: standalone)").matches,
    hasWindowPushManager: "pushManager" in window,
    hasExistingSubscription,
    vapidLength: VAPID_PUBLIC_KEY.length,
    isDormant: isDormant(),
    elapsedMs: Math.min(Math.max(Math.round(Date.now() - startedAt), 0), 2 * A_MINUTE),
  };
}

export async function unsubscribeFromPush(): Promise<PushState> {
  const registration = await getActivePushRegistration();
  const subscription = await registration.pushManager.getSubscription();

  if (subscription) {
    // WARN: The row goes first. `unsubscribe()` is what makes the endpoint unrecoverable, so failing after it would strand a row that can never be matched again.
    await deleteSubscription(subscription.endpoint);
    await subscription.unsubscribe();
  }

  return offState("off");
}

/**
 * Stores 알림 소리 for this installation (`REQUIREMENTS.md § 16.1.`).
 *
 * WARN: The endpoint is read here rather than held by the row. It is the server's
 * key for this device, it rotates without notice, and a copy carried in React state
 * would silence — or fail to silence — whichever device the page was opened on last.
 */
export async function setPushSoundEnabled(soundEnabled: boolean): Promise<void> {
  const registration = await getActivePushRegistration();
  const subscription = await registration.pushManager.getSubscription();

  if (!subscription) {
    throw new Error("no push subscription on this device to store the preference on");
  }

  await updateSubscriptionSound(subscription.endpoint, soundEnabled);
}

/**
 * Stores 알림 내용 표시 for this installation (`REQUIREMENTS.md § 16.1.`).
 */
export async function setPushPreviewEnabled(previewEnabled: boolean): Promise<void> {
  const registration = await getActivePushRegistration();
  const subscription = await registration.pushManager.getSubscription();

  if (!subscription) {
    throw new Error("no push subscription on this device to store the preference on");
  }

  await updateSubscriptionPreview(subscription.endpoint, previewEnabled);
}

async function ensurePushSubscription(
  registration: ServiceWorkerRegistration,
  applicationServerKey: Uint8Array<ArrayBuffer>,
): Promise<PushSubscription> {
  const existing = await registration.pushManager.getSubscription();

  if (existing) {
    if (
      hasMatchingApplicationServerKey(existing, applicationServerKey) &&
      hasValidSubscriptionKeys(existing)
    ) {
      return existing;
    }

    // INFO: REQUIREMENTS.md § 16.1. Subscribing while an incompatible or key-less subscription exists throws `InvalidStateError` on WebKit, so retire it first.
    await existing.unsubscribe().catch(() => undefined);
  }

  try {
    return await registration.pushManager.subscribe({
      // WARN: Required. A subscription without it is rejected outright, and it is the promise the § 16.1. worker keeps by showing a banner whenever no window is visible.
      userVisibleOnly: true,
      applicationServerKey,
    });
  } catch (error) {
    const isInvalidState =
      (error instanceof DOMException || error instanceof Error) &&
      error.name === "InvalidStateError";

    if (!isInvalidState) {
      throw error;
    }

    const stale = await registration.pushManager.getSubscription().catch(() => null);

    if (stale) {
      await stale.unsubscribe().catch(() => undefined);
    }

    return registration.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey,
    });
  }
}

function hasMatchingApplicationServerKey(
  subscription: PushSubscription,
  expected: Uint8Array<ArrayBuffer>,
): boolean {
  const current = subscription.options?.applicationServerKey;

  if (!current) {
    return true;
  }

  const currentBytes = new Uint8Array(current);

  return (
    currentBytes.length === expected.length &&
    currentBytes.every((byte, index) => byte === expected[index])
  );
}

function hasValidSubscriptionKeys(subscription: PushSubscription): boolean {
  const input = toSubscriptionInput(subscription);

  return input.endpoint !== "" && input.p256dh !== "" && input.auth !== "";
}

// WARN: REQUIREMENTS.md § 16.1. `serviceWorker.register()` resolves while the worker is still `installing`, and WebKit rejects `pushManager.subscribe()` with `InvalidStateError` until an activated worker exists.
async function getActivePushRegistration(): Promise<ServiceWorkerRegistration> {
  const registration = await registerPushWorker();

  if (registration.active?.state === "activated") {
    return registration;
  }

  return waitForActiveWorker(registration);
}

function waitForActiveWorker(
  registration: ServiceWorkerRegistration,
): Promise<ServiceWorkerRegistration> {
  const pendingWorker = registration.active ?? registration.waiting ?? registration.installing;

  return new Promise((resolve, reject) => {
    let settled = false;

    const finish = (callback: () => void) => {
      if (settled) {
        return;
      }

      settled = true;
      clearTimeout(timer);
      pendingWorker?.removeEventListener("statechange", handleStateChange);
      callback();
    };

    const handleStateChange = () => {
      if (registration.active?.state === "activated") {
        finish(() => resolve(registration));

        return;
      }

      if (pendingWorker?.state === "redundant") {
        finish(() => reject(new Error("service worker became redundant before activating")));
      }
    };

    const timer = setTimeout(() => {
      finish(() => reject(new Error("timed out waiting for service worker activation")));
    }, WORKER_ACTIVATION_TIMEOUT);

    pendingWorker?.addEventListener("statechange", handleStateChange);

    void navigator.serviceWorker.ready.then(
      (readyRegistration) => finish(() => resolve(readyRegistration)),
      (error: unknown) => finish(() => reject(error)),
    );

    // INFO: Guard against the worker transitioning to `activated` or `redundant` between `register()` and attaching the listener above.
    handleStateChange();
  });
}

/**
 * WARN: REQUIREMENTS.md § 16. `?nocache=1` outside production, which is how the
 * worker is told to cache nothing — it is served raw from `public/` and can read no
 * environment of its own, so the flag has to ride on the URL. `sw.js` reads exactly
 * this parameter and the two have to move together.
 *
 * WARN: This makes the script URL differ between dev and production, and therefore
 * the registration. That is the intended effect rather than a side one: a worker
 * carrying a development bundle can never be the one an installed app is running.
 *
 * WARN: REQUIREMENTS.md § 16. In production the URL carries the build instead, and it
 * is what makes a deploy reach an installed client — a changed script URL is what the
 * browser installs on, where `sw.js`'s own bytes never move. Dev deliberately carries
 * no version: it would mint a registration per dev-server start, and § 16.1.'s push
 * subscription is bound to the one it replaces.
 */
function registerPushWorker(): Promise<ServiceWorkerRegistration> {
  const path = IS_DEV
    ? `${SERVICE_WORKER_PATH}?nocache=1`
    : `${SERVICE_WORKER_PATH}?v=${SERVICE_WORKER_VERSION}`;

  // INFO: `updateViaCache: "none"` on top of the no-store header — the browser has its own worker cache that HTTP headers alone do not reach.
  return navigator.serviceWorker.register(path, {
    scope: "/",
    updateViaCache: "none",
  });
}

function hasPushIntent(): boolean {
  return document.cookie
    .split("; ")
    .some((entry) => entry.startsWith(`${PUSH_INTENT_COOKIE_NAME}=`));
}

function offState(status: PushStatus): PushState {
  return {
    status,
    soundEnabled: DEFAULT_SOUND_ENABLED,
    previewEnabled: DEFAULT_PREVIEW_ENABLED,
  };
}

function toSubscriptionInput(subscription: PushSubscription): PushSubscriptionInput {
  const { endpoint, keys } = subscription.toJSON();

  return {
    endpoint: endpoint ?? subscription.endpoint,
    p256dh: keys?.p256dh ?? "",
    auth: keys?.auth ?? "",
    userAgent: navigator.userAgent,
  };
}

/** The VAPID public key is distributed base64url; `subscribe` wants the raw bytes. */
function toApplicationServerKey(base64Url: string): Uint8Array<ArrayBuffer> {
  const padded = base64Url.padEnd(base64Url.length + ((4 - (base64Url.length % 4)) % 4), "=");
  const binary = atob(padded.replace(/-/g, "+").replace(/_/g, "/"));
  const bytes = new Uint8Array(new ArrayBuffer(binary.length));

  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index);
  }

  return bytes;
}
