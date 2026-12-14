import { useCallback, useEffect, useRef } from "react";

const MARKER = "__backDismiss";

type MarkedState = { [MARKER]?: true } | null;

const isOnTop = () =>
  (window.history.state as MarkedState)?.[MARKER] === true;

/**
 * Lets the browser/OS back gesture close an overlay (menu, drawer) instead of
 * navigating away. While `open`, a history entry with the same URL is pushed
 * on top; going back pops it and closes the overlay. When the overlay is
 * closed some other way, that entry is popped so history stays as it was.
 *
 * Returns `closeThen(fn)`: closes the overlay and runs `fn` once the extra
 * entry is gone — use it to navigate from inside the overlay, so the new
 * route replaces nothing and the back stack stays clean.
 */
export function useBackDismiss(
  open: boolean,
  setOpen: (open: boolean) => void,
): (then?: () => void) => void {
  const setOpenRef = useRef(setOpen);
  useEffect(() => {
    setOpenRef.current = setOpen;
  });

  useEffect(() => {
    if (!open) return;
    // Keep react-router's own state (key, idx) so its POP handling sees no move.
    window.history.pushState(
      { ...(window.history.state as object | null), [MARKER]: true },
      "",
    );
    const onPop = () => setOpenRef.current(false);
    window.addEventListener("popstate", onPop);
    return () => {
      window.removeEventListener("popstate", onPop);
      // Closed from the UI: drop the entry we added. If a navigation already
      // replaced it, the marker is gone and there is nothing to undo.
      if (isOnTop()) window.history.back();
    };
  }, [open]);

  return useCallback((then?: () => void) => {
    if (then) {
      if (isOnTop()) {
        window.addEventListener("popstate", () => then(), { once: true });
      } else {
        queueMicrotask(then);
      }
    }
    setOpenRef.current(false);
  }, []);
}
