"use client";

import { useEffect, useState } from "react";
import { A_SECOND } from "../date/time";
import { isEditableElement } from "../dom/environment";
import { useIsCoarsePointer } from "./use-is-coarse-pointer";

// INFO: A collapsing address bar shrinks the viewport by roughly 60–80px; only a larger drop can be a keyboard.
export const MIN_KEYBOARD_HEIGHT = 160;

// INFO: DESIGN.md § 3.4. Published by the chat room while the emoticon sheet stands in the keyboard's slot; `VisualViewportSync` holds the resting height for as long as it is up.
export const KEYBOARD_OVERLAID_ATTRIBUTE = "data-keyboard-overlaid";

// INFO: REQUIREMENTS.md § 13.6. How long the visual viewport must go quiet before a keyboard animation counts as finished — neither engine reports the end of one.
// WARN: Not shorter. WebKit reports the slide in a handful of coarse steps, and a window narrower than the gap between two of them settles in the middle of the keyboard's move — which is the early end this exists to remove.
export const VIEWPORT_QUIET_WINDOW = A_SECOND / 5;

// INFO: DESIGN.md § 3.4. Staggered delays across the iOS app switcher spring (~350ms to 500ms) and standalone WebView expansion (~400ms to 900ms) where WebKit can restore height without a visualViewport resize event.
export const RESUME_STAGGER_DELAYS = [
  A_SECOND / 10,
  A_SECOND / 4,
  A_SECOND / 2,
  A_SECOND * 0.8,
  A_SECOND * 1.2,
] as const;

/**
 * Whether the visual viewport is still moving — a keyboard mid-slide, up or down.
 * The keyboard flag alone flips at `MIN_KEYBOARD_HEIGHT`, which is several frames
 * before the keys have arrived (REQUIREMENTS.md § 13.6.).
 *
 * WARN: `isEnabled` gates the subscription itself, not just the returned value — a
 * caller that only reads this while a sheet swap is in progress (REQUIREMENTS.md §
 * 13.6.) would otherwise re-render on every visual-viewport resize for the whole of
 * the conversation, keyboard steps included. The return is `isEnabled && isSettling`
 * rather than resetting the state on disable, so disabling never itself calls
 * `setState` from inside the effect.
 */
export function useIsViewportSettling(isEnabled: boolean): boolean {
  const [isSettling, setIsSettling] = useState(false);

  useEffect(() => {
    const viewport = window.visualViewport;

    if (!isEnabled || !viewport) {
      return;
    }

    let timer: ReturnType<typeof setTimeout>;

    viewport.addEventListener("resize", sync);

    // WARN: Reset on the way out, or a swap that ended on its timeout inside the quiet window latches `true` into the next one.
    return () => {
      clearTimeout(timer);
      viewport.removeEventListener("resize", sync);
      setIsSettling(false);
    };

    function sync() {
      setIsSettling(true);
      clearTimeout(timer);
      timer = setTimeout(() => setIsSettling(false), VIEWPORT_QUIET_WINDOW);
    }
  }, [isEnabled]);

  return isSettling;
}

/**
 * Whether the on-screen keyboard is currently covering part of the viewport.
 * Consumers use it to drop chrome that is anchored to the bottom of the
 * viewport (DESIGN.md § 7.3.), never to branch layout (AGENTS.md § 4.2.).
 */
export function useIsVirtualKeyboardOpen(): boolean {
  const isCoarsePointer = useIsCoarsePointer();
  const [isOpen, setIsOpen] = useState(false);

  useEffect(() => {
    const viewport = window.visualViewport;

    if (!isCoarsePointer || !viewport) {
      return;
    }

    // WARN: `resizes-content` shrinks the layout viewport too, so `innerHeight - visualViewport.height` stays ~0 — the drop from the tallest height seen at this width is the only signal left.
    let restingHeight = viewport.height;
    let restingWidth = viewport.width;
    let resumeTimers: ReturnType<typeof setTimeout>[] = [];
    let blurTimers: ReturnType<typeof setTimeout>[] = [];

    sync();
    viewport.addEventListener("resize", sync);
    window.addEventListener("resize", sync);
    // INFO: Focus moving between two fields keeps the keyboard up and fires no resize, so the opening signal needs this.
    document.addEventListener("focusin", sync);
    // WARN: WebKit frequently omits resize on keyboard dismissal upon blur. Staggered checks re-evaluate isOpen once keys slide down.
    document.addEventListener("focusout", onFocusOut);
    document.addEventListener("visibilitychange", resume);
    window.addEventListener("pageshow", resume);
    window.addEventListener("focus", resume);

    return () => {
      resumeTimers.forEach(clearTimeout);
      blurTimers.forEach(clearTimeout);
      viewport.removeEventListener("resize", sync);
      window.removeEventListener("resize", sync);
      document.removeEventListener("focusin", sync);
      document.removeEventListener("focusout", onFocusOut);
      document.removeEventListener("visibilitychange", resume);
      window.removeEventListener("pageshow", resume);
      window.removeEventListener("focus", resume);
    };

    function onFocusOut() {
      blurTimers.forEach(clearTimeout);
      blurTimers = [];
      sync();
      RESUME_STAGGER_DELAYS.forEach((delay) => {
        blurTimers.push(setTimeout(sync, delay));
      });
    }

    // WARN: DESIGN.md § 3.4. iOS closes the keyboard while the PWA is in the background and fires no `resize` on the way back, so the flag survives with no keys under it and the bars stay dropped; the late passes are WebKit reporting the restored height across the app switcher's spring transition, without an event of its own.
    function resume() {
      if (document.visibilityState !== "visible") {
        return;
      }

      resumeTimers.forEach(clearTimeout);
      resumeTimers = [];
      sync();
      RESUME_STAGGER_DELAYS.forEach((delay) => {
        resumeTimers.push(setTimeout(sync, delay));
      });
    }

    function sync() {
      const { width, height } = viewport as VisualViewport;

      if (width !== restingWidth) {
        restingWidth = width;
        restingHeight = height;
      }

      restingHeight = Math.max(restingHeight, height);

      const isCovered = restingHeight - height > MIN_KEYBOARD_HEIGHT;

      // INFO: The height drop alone misreads a short viewport; focus alone stays true after Android's back button closes the keyboard without blurring the field.
      // WARN: DESIGN.md § 7.3. Opening takes both signals, closing takes the viewport alone. `focusout` lands the frame the field is blurred while WebKit only reports the restored height once the keys have finished sliding, so an AND here dropped the flag ~250ms early and the bars rose against a shell edge still halfway up the screen.
      setIsOpen((current) =>
        current ? isCovered : isCovered && isEditableElement(document.activeElement),
      );
    }
  }, [isCoarsePointer]);

  // WARN: Gated on the pointer here rather than reset inside the effect — a device that gains a fine pointer mid-session (an iPad picking up a trackpad) leaves the effect with no listener to clear a stale `true`, which would unmount the tab bar for good.
  return isCoarsePointer && isOpen;
}
