import { arrowsFor, type DiagramType } from "@diagramdesk/puml";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { Box, PartRef } from "./parts.ts";

export type Mode = { kind: "rename" } | { kind: "connect"; to: string | null; at: { x: number; y: number } | null };

interface Props {
  type: DiagramType;
  selected: PartRef;
  box: Box;
  bounds: { w: number; h: number };
  mode: Mode | null;
  text: string | null;
  targets: string[];
  byKeyboard: boolean;
  onMode(mode: Mode | null): void;
  onRename(text: string): boolean;
  onConnect(to: string, arrow: string): void;
  onMove(step: -1 | 1): void;
  onClose(): void;
}

/** The tools that appear next to whatever is selected on the drawing. */
export function EditLayer(props: Props) {
  const { type, selected, box, bounds, mode, text, targets, byKeyboard } = props;
  const isArrow = selected.kind === "arrow";
  const above = box.top > 56;
  const tools = useRef<HTMLDivElement>(null);
  const [toolsWidth, setToolsWidth] = useState(0);
  useLayoutEffect(() => {
    if (tools.current) setToolsWidth(tools.current.offsetWidth);
  }, [selected, mode, bounds]);
  const left = Math.max(8, Math.min(box.left, bounds.w - (toolsWidth || 240) - 8));
  useEffect(() => {
    if (byKeyboard) tools.current?.querySelector("button")?.focus();
  }, [byKeyboard, selected]);
  const place = { left, top: above ? box.top - 42 : Math.min(box.top + box.height + 10, bounds.h - 40) };
  return (
    <div
      className="edit-layer"
      onPointerDown={(event) => event.stopPropagation()}
      onKeyDown={(event) => {
        event.stopPropagation();
        if (event.key !== "Escape") return;
        if (mode) props.onMode(null);
        else props.onClose();
      }}
    >
      {mode?.kind === "rename" && text !== null ? (
        <NameField
          initial={text}
          label={isArrow ? "Arrow label" : "Name"}
          box={box}
          bounds={bounds}
          onDone={props.onRename}
          onCancel={() => props.onMode(null)}
        />
      ) : mode?.kind === "connect" ? (
        <ConnectMenu
          key={mode.to ?? "targets"}
          type={type}
          targets={targets}
          to={mode.to}
          place={mode.at ? { left: Math.min(mode.at.x, bounds.w - 240), top: Math.min(mode.at.y, bounds.h - 230) } : place}
          onTarget={(to) => props.onMode({ kind: "connect", to, at: mode.at })}
          onArrow={(arrow) => props.onConnect(mode.to!, arrow)}
        />
      ) : (
        <div ref={tools} className="part-tools" role="toolbar" aria-label="Edit selection" style={place}>
          {text !== null && (
            <button type="button" onClick={() => props.onMode({ kind: "rename" })}>
              {isArrow ? "Label" : "Rename"}
            </button>
          )}
          {!isArrow && arrowsFor(type).length > 0 && (
            <button type="button" onClick={() => props.onMode({ kind: "connect", to: null, at: null })}>
              Connect
            </button>
          )}
          {type === "sequence" && (
            <>
              <button type="button" onClick={() => props.onMove(-1)}>
                {isArrow ? "Move up" : "Move left"}
              </button>
              <button type="button" onClick={() => props.onMove(1)}>
                {isArrow ? "Move down" : "Move right"}
              </button>
            </>
          )}
        </div>
      )}
    </div>
  );
}

interface NameFieldProps {
  initial: string;
  label: string;
  box: Box;
  bounds: { w: number; h: number };
  onDone(text: string): boolean;
  onCancel(): void;
}

function NameField({ initial, label, box, bounds, onDone, onCancel }: NameFieldProps) {
  const [value, setValue] = useState(initial);
  const input = useRef<HTMLInputElement>(null);
  const finished = useRef(false);
  useEffect(() => input.current!.select(), []);
  const width = Math.min(Math.max(box.width + 24, 190), bounds.w - 32);
  const left = Math.max(16, Math.min(box.left + box.width / 2 - width / 2, bounds.w - width - 16));
  const top = Math.max(16, Math.min(box.top + Math.min(box.height, 40) / 2 - 18, bounds.h - 52));
  function finish() {
    if (finished.current) return;
    if (value === initial) {
      finished.current = true;
      onCancel();
    } else {
      finished.current = onDone(value);
    }
  }
  return (
    <input
      ref={input}
      className="name-field"
      aria-label={label}
      placeholder={label}
      autoFocus
      value={value}
      style={{ left, top, width }}
      onChange={(event) => setValue(event.target.value)}
      onBlur={() => {
        finish();
        if (!finished.current) onCancel();
      }}
      onKeyDown={(event) => {
        if (event.key === "Enter") finish();
        if (event.key === "Escape") finished.current = true;
      }}
    />
  );
}

interface ConnectMenuProps {
  type: DiagramType;
  targets: string[];
  to: string | null;
  place: { left: number; top: number };
  onTarget(name: string): void;
  onArrow(code: string): void;
}

function ConnectMenu({ type, targets, to, place, onTarget, onArrow }: ConnectMenuProps) {
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => root.current!.querySelector("button")?.focus(), []);
  const title = to === null ? "Connect to" : "Kind of arrow";
  return (
    <div
      ref={root}
      className="connect-menu"
      role="menu"
      aria-label={title}
      style={place}
      onKeyDown={(event) => {
        const step = { ArrowDown: 1, ArrowUp: -1 }[event.key];
        if (!step) return;
        event.preventDefault();
        const all = [...root.current!.querySelectorAll("button")];
        const at = all.indexOf(document.activeElement as HTMLButtonElement);
        all[(at + step + all.length) % all.length]?.focus();
      }}
    >
      <p>{title}</p>
      {to === null
        ? targets.map((name) => (
            <button key={name} type="button" role="menuitem" onClick={() => onTarget(name)}>
              {name}
            </button>
          ))
        : arrowsFor(type).map((arrow) => (
            <button key={arrow.code} type="button" role="menuitem" onClick={() => onArrow(arrow.code)}>
              <span>{arrow.label}</span>
              <code>{arrow.code}</code>
            </button>
          ))}
    </div>
  );
}
