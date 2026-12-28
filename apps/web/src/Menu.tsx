import { useCallback, useEffect, useId, useRef, useState, type KeyboardEvent } from "react";
import { useDismiss } from "./useDismiss.ts";

export interface MenuItem {
  /** Needed when two items can have the same label. */
  id?: string;
  label: string;
  detail?: string;
  disabled?: boolean;
  onSelect(): void;
}

export function Menu({ label, items }: { label: string; items: MenuItem[] }) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const id = useId();
  useDismiss(root, open, useCallback(() => setOpen(false), []));

  useEffect(() => {
    if (open) root.current!.querySelector<HTMLElement>("[role=menuitem]:not(:disabled)")?.focus();
  }, [open]);

  function onKeyDown(event: KeyboardEvent) {
    if (!open) return;
    if (event.key === "Tab") return setOpen(false);
    if (event.key === "Escape") {
      setOpen(false);
      button.current!.focus();
      return;
    }
    const step = { ArrowDown: 1, ArrowUp: -1 }[event.key];
    if (!step) return;
    event.preventDefault();
    const all = [...root.current!.querySelectorAll<HTMLElement>("[role=menuitem]:not(:disabled)")];
    const at = all.indexOf(document.activeElement as HTMLElement);
    all[(at + step + all.length) % all.length]?.focus();
  }

  return (
    <div className="menu" ref={root} onKeyDown={onKeyDown}>
      <button
        ref={button}
        type="button"
        className="bar-button"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        onClick={() => setOpen(!open)}
      >
        {label}
      </button>
      {open && (
        <div className="menu-list" role="menu" id={id} aria-label={label}>
          {items.map((item) => (
            <button
              key={item.id ?? item.label}
              type="button"
              role="menuitem"
              disabled={item.disabled}
              onClick={() => {
                setOpen(false);
                // The item disappears. A dialog it opens gives the focus back to this button.
                button.current!.focus();
                item.onSelect();
              }}
            >
              <span>{item.label}</span>
              {item.detail && <span className="menu-detail">{item.detail}</span>}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
