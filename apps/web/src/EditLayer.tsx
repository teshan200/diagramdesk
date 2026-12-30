import { arrowsFor, coloursFor, isNote, takesNotes, type ArrowKind, type DiagramType } from "@diagramdesk/puml";
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { arrowWord, type Box, type PartRef } from "./parts.ts";

export type Mode =
  | { kind: "rename" | "colour" | "note" | "attribute" | "kind" }
  | { kind: "connect"; to: string | null; at: { x: number; y: number } | null };

interface Props {
  type: DiagramType;
  selected: PartRef;
  box: Box;
  /** Where the row of shapes that this one stands in begins. The tools go above it. */
  rowTop: number;
  bounds: { w: number; h: number };
  mode: Mode | null;
  text: string | null;
  /** The colour set in the code, null for none, undefined when it cannot have one. */
  colour: string | null | undefined;
  targets: string[];
  /** What can join the two parts being connected. */
  arrows: ArrowKind[];
  canConnect: boolean;
  /** What a part of a Chen diagram can be, such as a key. */
  kinds: { now: string; choices: { label: string; code: string }[] } | null;
  byKeyboard: boolean;
  onMode(mode: Mode | null): void;
  onRename(text: string): boolean;
  onTarget(to: string): void;
  onConnect(to: string, arrow: string): void;
  onKind(code: string): void;
  onAttribute(text: string): boolean;
  onMove(step: -1 | 1): void;
  onColour(colour: string | null): void;
  onNote(text: string): boolean;
  onDelete(): void;
  onClose(): void;
}

/** The tools that appear next to whatever is selected on the drawing. */
export function EditLayer(props: Props) {
  const { type, selected, box, rowTop, bounds, mode, text, colour, targets, arrows, canConnect, kinds, byKeyboard } = props;
  const isArrow = selected.kind === "arrow";
  const word = arrowWord(type);
  const tools = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 240, h: 34 });
  useLayoutEffect(() => {
    const bar = tools.current;
    if (bar) setSize({ w: bar.offsetWidth, h: bar.offsetHeight });
  }, [selected, mode, bounds]);
  const left = Math.max(8, Math.min(box.left, bounds.w - size.w - 8));
  useEffect(() => {
    if (byKeyboard) tools.current?.querySelector("button")?.focus();
  }, [byKeyboard, selected]);
  const above = rowTop > size.h + 22;
  const place = { left, top: above ? rowTop - size.h - 8 : Math.min(box.top + box.height + 10, bounds.h - size.h - 6) };
  const menuPlace = { left: Math.min(left, bounds.w - 238), top: Math.max(8, Math.min(place.top, bounds.h - 262)) };
  const isPlain = arrowsFor(type).length > 0 && text !== null && !(selected.kind === "part" && isNote(selected.name));
  const canNote = isPlain && takesNotes(type);
  return (
    <div
      className="edit-layer"
      onPointerDown={(event) => event.stopPropagation()}
      onKeyDown={(event) => {
        event.stopPropagation();
        if (event.key === "Delete" && !mode) props.onDelete();
        if (event.key !== "Escape") return;
        if (mode) props.onMode(null);
        else props.onClose();
      }}
    >
      {mode?.kind === "rename" && text !== null ? (
        <NameField
          initial={text}
          label={!isArrow ? "Name" : type === "chen" ? "Count" : `${word[0]!.toUpperCase()}${word.slice(1)} label`}
          box={box}
          bounds={bounds}
          onDone={props.onRename}
          onCancel={() => props.onMode(null)}
        />
      ) : mode?.kind === "note" || mode?.kind === "attribute" ? (
        <NameField
          initial=""
          label={mode.kind === "note" ? "Note" : "New attribute"}
          box={box}
          bounds={bounds}
          onDone={mode.kind === "note" ? props.onNote : props.onAttribute}
          onCancel={() => props.onMode(null)}
        />
      ) : mode?.kind === "kind" && kinds ? (
        <Menu title="Kind" place={menuPlace}>
          {kinds.choices.map(({ label, code }) => (
            <button key={label} type="button" role="menuitemradio" aria-checked={code === kinds.now} onClick={() => props.onKind(code)}>
              <span>{label}</span>
            </button>
          ))}
        </Menu>
      ) : mode?.kind === "colour" ? (
        <ColourMenu kind={selected.kind} current={colour ?? null} place={menuPlace} onColour={props.onColour} />
      ) : mode?.kind === "connect" ? (
        <ConnectMenu
          key={mode.to ?? "targets"}
          title={mode.to === null ? "Connect to" : `Kind of ${word}`}
          arrows={arrows}
          targets={targets}
          to={mode.to}
          place={mode.at ? { left: Math.min(mode.at.x, bounds.w - 240), top: Math.min(mode.at.y, bounds.h - 230) } : menuPlace}
          onTarget={props.onTarget}
          onArrow={(arrow) => props.onConnect(mode.to!, arrow)}
        />
      ) : (
        <div ref={tools} className="part-tools" role="toolbar" aria-label={isArrow ? `Edit ${word} ${text ?? ""}`.trim() : isNote(selected.name) ? "Edit note" : `Edit ${text ?? selected.name}`} style={{ ...place, maxWidth: bounds.w - 16 }}>
          {text !== null && (
            <button type="button" onClick={() => props.onMode({ kind: "rename" })}>
              {!isArrow ? "Rename" : type === "chen" ? "Count" : "Label"}
            </button>
          )}
          {isPlain && canConnect && (
            <button type="button" onClick={() => props.onMode({ kind: "connect", to: null, at: null })}>
              Connect
            </button>
          )}
          {type === "chen" && !isArrow && (
            <button type="button" aria-label="Add attribute" onClick={() => props.onMode({ kind: "attribute" })}>
              Attribute
            </button>
          )}
          {kinds && (
            <button type="button" onClick={() => props.onMode({ kind: "kind" })}>
              Kind
            </button>
          )}
          {type === "sequence" && (
            <>
              <MoveButton label={isArrow ? "Move up" : "Move left"} mark={isArrow ? "M10 16V4M6 8l4-4 4 4" : "M16 10H4M8 6l-4 4 4 4"} onClick={() => props.onMove(-1)} />
              <MoveButton label={isArrow ? "Move down" : "Move right"} mark={isArrow ? "M10 4v12M6 12l4 4 4-4" : "M4 10h12M12 6l4 4-4 4"} onClick={() => props.onMove(1)} />
            </>
          )}
          {colour !== undefined && (
            <button type="button" onClick={() => props.onMode({ kind: "colour" })}>
              Colour
            </button>
          )}
          {canNote && (
            <button type="button" aria-label="Add note" onClick={() => props.onMode({ kind: "note" })}>
              Note
            </button>
          )}
          <button type="button" onClick={props.onDelete}>
            Delete
          </button>
        </div>
      )}
    </div>
  );
}

function MoveButton({ label, mark, onClick }: { label: string; mark: string; onClick(): void }) {
  return (
    <button type="button" aria-label={label} title={label} onClick={onClick}>
      <svg className="icon" viewBox="0 0 20 20" aria-hidden="true">
        <path d={mark} />
      </svg>
    </button>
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

interface MenuProps {
  title: string;
  place: { left: number; top: number };
  children: ReactNode;
}

function Menu({ title, place, children }: MenuProps) {
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => (root.current!.querySelector<HTMLElement>("[aria-checked=true]") ?? root.current!.querySelector("button"))?.focus(), []);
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
      {children}
    </div>
  );
}

interface ColourMenuProps {
  kind: PartRef["kind"];
  current: string | null;
  place: { left: number; top: number };
  onColour(colour: string | null): void;
}

function ColourMenu({ kind, current, place, onColour }: ColourMenuProps) {
  const choices = [{ label: "No colour", code: null }, ...coloursFor(kind)];
  return (
    <Menu title="Colour" place={place}>
      {choices.map(({ label, code }) => (
        <button
          key={label}
          type="button"
          role="menuitemradio"
          aria-checked={code === (current?.toUpperCase() ?? null)}
          onClick={() => onColour(code)}
        >
          <span>{label}</span>
          <i className="swatch" data-kind={kind} style={code ? { background: code } : undefined} />
        </button>
      ))}
    </Menu>
  );
}

interface ConnectMenuProps {
  title: string;
  arrows: ArrowKind[];
  targets: string[];
  to: string | null;
  place: { left: number; top: number };
  onTarget(name: string): void;
  onArrow(code: string): void;
}

function ConnectMenu({ title, arrows, targets, to, place, onTarget, onArrow }: ConnectMenuProps) {
  return (
    <Menu title={title} place={place}>
      {to === null
        ? targets.map((name) => (
            <button key={name} type="button" role="menuitem" onClick={() => onTarget(name)}>
              {name}
            </button>
          ))
        : arrows.map((arrow) => (
            <button key={arrow.code} type="button" role="menuitem" onClick={() => onArrow(arrow.code)}>
              <span>{arrow.label}</span>
              <code>{arrow.code}</code>
            </button>
          ))}
    </Menu>
  );
}
