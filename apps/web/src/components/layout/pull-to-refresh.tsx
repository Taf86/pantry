import { useSync } from "@/hooks/use-sync";
import { cn } from "@/lib/utils";
import { RefreshCwIcon } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

/** How far the finger must drag, past the top of the page, to sync. */
const THRESHOLD = 64;
const MAX_PULL = 96;
/** The indicator follows the finger at this fraction of the drag. */
const RESISTANCE = 0.5;

/** Touches that start in these scroll or close something of their own. */
const IGNORED =
  '[role="dialog"], [role="alertdialog"], [role="listbox"], [role="menu"]';

/**
 * Pulling down from the top of the page syncs, like the browser's own
 * pull-to-refresh, which is turned off while this is mounted so it does not
 * reload the whole app instead.
 */
export default function PullToRefresh() {
  const { t } = useTranslation();
  const { sync, syncing } = useSync();
  const [pull, setPull] = useState(0);
  const start = useRef<number | null>(null);
  const pullRef = useRef(0);
  const syncingRef = useRef(false);

  useEffect(() => {
    syncingRef.current = syncing;
  }, [syncing]);

  useEffect(() => {
    const root = document.documentElement;
    const previous = root.style.overscrollBehaviorY;
    root.style.overscrollBehaviorY = "contain";

    const setBoth = (value: number) => {
      pullRef.current = value;
      setPull(value);
    };

    const onStart = (event: TouchEvent) => {
      const target = event.target as Element | null;
      if (
        syncingRef.current ||
        event.touches.length !== 1 ||
        window.scrollY > 0 ||
        target?.closest(IGNORED)
      ) {
        start.current = null;
        return;
      }
      start.current = event.touches[0]?.clientY ?? null;
    };

    const onMove = (event: TouchEvent) => {
      if (start.current === null) return;
      const y = event.touches[0]?.clientY ?? start.current;
      const dy = y - start.current;
      if (dy <= 0 || window.scrollY > 0) {
        if (pullRef.current !== 0) setBoth(0);
        return;
      }
      setBoth(Math.min(dy * RESISTANCE, MAX_PULL));
    };

    const onEnd = () => {
      if (start.current === null) return;
      start.current = null;
      const reached = pullRef.current >= THRESHOLD;
      setBoth(0);
      if (reached) void sync();
    };

    window.addEventListener("touchstart", onStart, { passive: true });
    window.addEventListener("touchmove", onMove, { passive: true });
    window.addEventListener("touchend", onEnd);
    window.addEventListener("touchcancel", onEnd);
    return () => {
      root.style.overscrollBehaviorY = previous;
      window.removeEventListener("touchstart", onStart);
      window.removeEventListener("touchmove", onMove);
      window.removeEventListener("touchend", onEnd);
      window.removeEventListener("touchcancel", onEnd);
    };
  }, [sync]);

  const visible = syncing || pull > 0;
  const offset = syncing ? THRESHOLD * 0.75 : pull * 0.75;

  return (
    <div
      aria-hidden={!syncing}
      className={cn(
        "pointer-events-none fixed inset-x-0 top-14 z-40 flex justify-center",
        !visible && "hidden",
      )}
      style={{ transform: `translateY(${offset - 40}px)` }}
    >
      <div
        role={syncing ? "status" : undefined}
        aria-label={syncing ? t("feature.navBar.syncing") : undefined}
        className="bg-background flex size-9 items-center justify-center rounded-full border shadow-md"
        style={{ opacity: syncing ? 1 : Math.min(pull / THRESHOLD, 1) }}
      >
        <RefreshCwIcon
          className={cn("size-4", syncing && "animate-spin")}
          style={
            syncing
              ? undefined
              : { transform: `rotate(${(pull / THRESHOLD) * 270}deg)` }
          }
        />
      </div>
    </div>
  );
}
