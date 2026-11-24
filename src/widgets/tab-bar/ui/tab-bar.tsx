"use client";

import { useChatStream } from "@/features/chat-stream";
import {
  ARCHIVE_ROUTE,
  CALENDAR_ROUTE,
  CHAT_ROUTE,
  GEEKNEWS_ROUTE,
  isUnderRoute,
  TIME_LETTERS_ROUTE,
  VOCA_ROUTE,
} from "@/shared/config";
import { cn, useOfficeMode, usePendingTab } from "@/shared/lib";
import { Badge, Link, toast } from "@/shared/ui";
import { usePathname } from "next/navigation";
import { TABS } from "../model/tabs";

export type TabBarProps = {
  className?: string;
  /**
   * REQUIREMENTS.md § 11.5. A dot on 캘린더 when something falls on today.
   *
   * INFO: Resolved by the shell's server render rather than over the stream. It
   * changes at most once a day and on a write the user themselves made, and
   * `user_changed` (§ 8.4.) carries `users` rows — not events.
   */
  hasEventToday?: boolean;
};

// INFO: DESIGN.md § 7.3. The glyphs stay outlined in both states — lucide ships no filled variant for these four.
export function TabBar({ className, hasEventToday = false }: TabBarProps) {
  // INFO: REQUIREMENTS.md § 8.8. Live off the shell's stream rather than resolved once per page load — the badge has to move while the user is standing on another tab.
  const { unreadCount } = useChatStream();
  const { isOfficeMode } = useOfficeMode();
  const pathname = usePathname();
  // INFO: DESIGN.md § 7.3. Every tab screen is dynamic, so the click is held for a server round trip; the fill moves on the tap instead of when the route commits.
  const { pendingTab, setPendingTab } = usePendingTab(pathname);

  // INFO: 채팅 화면 및 놀이터 하위 독립 뷰(개발자 뉴스, 영단어, 타임머신 편지)는 전용 헤더·뒤로가기 버튼을 가지므로 탭바를 노출하지 않는다.
  const isLeaving =
    isUnderRoute(pathname, CHAT_ROUTE) ||
    isUnderRoute(pathname, GEEKNEWS_ROUTE) ||
    isUnderRoute(pathname, VOCA_ROUTE) ||
    isUnderRoute(pathname, TIME_LETTERS_ROUTE);

  const activePath = pendingTab?.route ?? pathname;
  const activeIndex = TABS.findIndex(({ route }) => isUnderRoute(activePath, route));

  // INFO: DESIGN.md § 7.3. Leaving for the keyboard is `BottomOverlay`'s job — unmounting here would step `--bottom-inset` on its own timeline and tear the composer's motion in two.
  return (
    <nav
      // INFO: DESIGN.md § 7.3. The lift off the bottom edge is `BottomOverlay`'s `bottom`, not padding here — see the WARN there.
      // INFO: DESIGN.md § 7.3. 채팅 takes the bar away by dropping it past the bottom edge, which is where the composer rises from in the same beat (§ 6.6.).
      // WARN: DESIGN.md § 7.3. Translated and never unmounted. A `return null` steps `--bottom-inset` the frame the route commits, which is what drops the composer a bar's height while the reader watches.
      className={cn(
        // INFO: AGENTS.md § 4.1. The rail takes over at `md` and replaces this bar rather than sitting beside it.
        "px-md transition-[translate] duration-(--duration-route-enter) ease-route motion-reduce:transition-none md:hidden",
        isLeaving && "translate-y-(--tab-bar-drop)",
        className,
      )}
      // WARN: The bar is off screen but still laid out, so its tab stops have to be taken out by hand.
      inert={isLeaving}
      aria-label="주요 화면"
    >
      {/* WARN: No `shadow-floating`. The pill sits over the obscured content inset, and iOS 26 Safari blurs whatever is behind its toolbar — the shadow bled through as a dark wash across the bar. The hairline carries the lift on its own. */}
      <div className="pointer-events-auto mx-auto flex h-(--tab-bar-height) max-w-(--tab-bar-max-width) items-stretch rounded-full border border-hairline glass p-2xs">
        {/* INFO: DESIGN.md § 7.3. The fill's own track, so it measures against the padded row of items rather than the pill's border box. */}
        <div className="relative flex flex-1 items-stretch">
          {activeIndex >= 0 && (
            // INFO: DESIGN.md § 7.3. One fill for the whole bar rather than one per tab, so a switch travels it across instead of lighting a second one.
            // WARN: DESIGN.md § 7.3. A percentage of the fill's own box, so the travel needs no measurement — the columns are `flex-1` and have no pixel geometry to read until layout.
            <span
              className="pointer-events-none absolute inset-y-0 left-0 rounded-full bg-primary-tint transition-[translate] duration-(--duration-tab-travel) ease-route motion-reduce:duration-0"
              aria-hidden="true"
              style={{
                width: `calc(100% / ${TABS.length})`,
                translate: `${activeIndex * 100}% 0`,
              }}
            />
          )}
          {/* WARN: DESIGN.md § 7.3. The list is lifted over the fill explicitly, never by DOM order. `Link` makes an anchor `relative` only when `haptic` is on, and `haptic` is off on the active tab — the one tab the fill is parked under is therefore the one non-positioned anchor, and its `focus-visible` ring would paint beneath an opaque `primary-tint`. */}
          <ul className="relative z-10 flex flex-1 items-stretch">
            {TABS.map(({ route, href, label, Icon }) => {
              const isActive = isUnderRoute(activePath, route);
              const isArchive = route === ARCHIVE_ROUTE;
              // INFO: DESIGN.md § 7.3. Crossed over the fill's own duration rather than swapped, so the pair lands with the fill instead of turning `primary` while it is still travelling.
              // WARN: `--duration-tab-travel`, and it MUST track whatever the fill above uses. Left on `--duration-state` the label lands before the fill is halfway across and sits `primary` on bare glass waiting for it — the exact snap this crossfade exists to prevent, and it widens every time the travel is slowed.
              // WARN: `motion-reduce:duration-0` has to track the fill's too, or the desync this crossfade prevents comes back inverted under reduced motion — the fill snapping instantly while the glyph and label take the full travel. DESIGN.md § 7.3.'s contract is that the travel drops to 0s for both.
              const stateClassName = cn(
                "transition-colors duration-(--duration-tab-travel) motion-reduce:duration-0",
                isActive ? "text-primary" : "text-meta group-hover:text-ink",
              );

              return (
                <li key={route} className="flex-1">
                  <Link
                    // INFO: DESIGN.md § 3.2. On top of the callout suppression `Link` already carries: the labels are chrome, so a hold that finds no preview must not raise the selection magnifier over 채팅 instead.
                    className={cn(
                      "group flex size-full min-h-11 flex-col items-center justify-center rounded-full transition-colors duration-(--duration-state) outline-none select-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-inset",
                      !isActive && "hover:bg-surface-soft",
                    )}
                    href={href}
                    // INFO: Only off the tab the user is standing on — re-tapping the current tab switches nothing, so it has nothing to confirm.
                    haptic={!isActive && !(isArchive && isOfficeMode)}
                    aria-current={isActive ? "page" : undefined}
                    onClick={(event) => {
                      if (isArchive && isOfficeMode) {
                        event.preventDefault();
                        toast.info("오피스 모드가 켜져 있어 보관함에 진입할 수 없어요");
                      }
                    }}
                    // INFO: `onNavigate` and not `onClick` — a ⌘-click opens a tab in a new window and switches nothing here, and Next skips this handler for exactly those.
                    onNavigate={() => {
                      if (isArchive && isOfficeMode) {
                        return;
                      }
                      setPendingTab(route);
                    }}
                  >
                    {/* WARN: DESIGN.md § 4.7.2. The bloom is on the glyph stack and not the anchor. The anchor is a quarter of the pill wide, so at this dial its hover fill and focus ring would swell a third of a column past the pill and over the tabs beside it — and the fill it used to spring with now travels behind the items (§ 7.3.) rather than riding it. */}
                    {/* WARN: DESIGN.md § 4.7.2. It is reached through the anchor's `.group`, which is the descendant form of `[data-pressed]` — the only one that fires under a finger, since `HapticTap` marks the anchor and not this span. */}
                    <span className="flex press-bloom flex-col items-center gap-0.5 [--press-scale:1.25]">
                      <span className="relative">
                        <Icon className={cn("size-5", stateClassName)} strokeWidth={1.75} />
                        {route === CHAT_ROUTE && unreadCount > 0 && (
                          <Badge className="absolute -top-1 -right-2">
                            {unreadCount > 99 ? "99+" : unreadCount}
                          </Badge>
                        )}
                        {/* INFO: REQUIREMENTS.md § 11.5. A single dot, never a count — the calendar's news is that there is something today, not how much. */}
                        {route === CALENDAR_ROUTE && !!hasEventToday && (
                          <span className="absolute -top-0.5 -right-1 size-1.5 rounded-full bg-primary" />
                        )}
                      </span>
                      <span className={cn("text-tab-label", stateClassName)}>{label}</span>
                    </span>
                  </Link>
                </li>
              );
            })}
          </ul>
        </div>
      </div>
    </nav>
  );
}
