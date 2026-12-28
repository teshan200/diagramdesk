import { useEffect, type RefObject } from "react";

/** Closes something open when the pointer goes down anywhere else. */
export function useDismiss(root: RefObject<HTMLElement | null>, open: boolean, close: () => void) {
  useEffect(() => {
    if (!open) return;
    const onOutside = (event: Event) => {
      if (!root.current!.contains(event.target as Node)) close();
    };
    addEventListener("pointerdown", onOutside);
    return () => removeEventListener("pointerdown", onOutside);
  }, [root, open, close]);
}
