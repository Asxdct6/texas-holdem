import { useEffect, useRef } from "react";

/**
 * Closes a popover at a press anywhere else, and lets that press do its own work too: with the ⋯
 * menu open, the first click on 跟注 still calls. What belongs to the popover (itself, the button
 * that opens it) carries `data-pop={name}`.
 */
export function useClickAway(name: string, open: boolean, onClose: () => void) {
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      if (!(e.target instanceof Element && e.target.closest(`[data-pop="${name}"]`))) close.current();
    };
    document.addEventListener("pointerdown", onDown, true);
    return () => document.removeEventListener("pointerdown", onDown, true);
  }, [name, open]);
}
