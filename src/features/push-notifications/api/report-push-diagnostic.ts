import { PUSH_DIAGNOSTIC_PATH } from "@/shared/config";

export type PushDiagnosticPayload = {
  step: string;
  errorName?: string;
  errorMessage?: string;
  permissionBefore?: string;
  permissionAfter?: string;
  requestResult?: string;
  swState?: string;
  swScriptUrl?: string;
  hasController?: boolean;
  standalone?: boolean;
  hasWindowPushManager?: boolean;
  hasExistingSubscription?: boolean;
  vapidLength?: number;
  isDormant?: boolean;
  elapsedMs?: number;
};

/** Best-effort diagnostic log for failed push toggles; uses plain `fetch` so failures inside encrypted `request()` still surface in server logs. */
export function reportPushDiagnostic(payload: PushDiagnosticPayload): void {
  if (typeof window === "undefined") {
    return;
  }

  void fetch(PUSH_DIAGNOSTIC_PATH, {
    method: "POST",
    credentials: "same-origin",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  }).catch(() => undefined);
}
