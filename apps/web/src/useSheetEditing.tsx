import {
  addAttribute,
  addNote,
  arrowLabel,
  arrowsBetween,
  arrowsFor,
  chenKinds,
  colourOf,
  connectParts,
  deleteArrow,
  deletePart,
  diffLines,
  followLine,
  isNote,
  joinedShape,
  moveMessage,
  orderParticipants,
  partName,
  renamePart,
  setArrowLabel,
  setChenKind,
  setColour,
  type DiagramType,
  type EditResult,
} from "@diagramdesk/puml";
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";
import { EditLayer, type Mode } from "./EditLayer.tsx";
import {
  arrowWord,
  boxOf,
  elementsOf,
  messagesInOrder,
  partAt,
  participantsInOrder,
  partNames,
  sameRef,
  type Box,
  type PartRef,
  type Placed,
} from "./parts.ts";

export interface Editing {
  type: DiagramType;
  source: string;
  /** False while the drawing is older than the code. Editing then waits. */
  ready: boolean;
  onEdit(source: string, line: number): void;
  /** Tells when an edit is under way, so that nothing else moves the code. */
  onBusy(busy: boolean): void;
  onUndo(): void;
  onRedo(): void;
}

interface Point {
  x: number;
  y: number;
}
type Gesture =
  | { kind: "message"; line: number; slot: number }
  | { kind: "participant"; name: string; slot: number }
  | { kind: "connect"; from: string; to: string | null; at: Point };

const count = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;
const middle = (box: Box): Point => ({ x: box.left + box.width / 2, y: box.top + box.height / 2 });

/** Where a dragged item would land: 0 is before the first, n is after the last. */
const slotAt = <T,>(items: Placed<T>[], position: number, axis: "x" | "y") =>
  items.filter((item) => middle(item.box)[axis] < position).length;

export function useSheetEditing(
  viewport: RefObject<HTMLDivElement | null>,
  editing: Editing | undefined,
  svg: string | null,
  bounds: { w: number; h: number },
  view: unknown,
) {
  const [selected, setSelected] = useState<PartRef | null>(null);
  const [hovered, setHovered] = useState<PartRef | null>(null);
  const [mode, setMode] = useState<Mode | null>(null);
  const [gesture, setGesture] = useState<Gesture | null>(null);
  const [notice, setNotice] = useState<{ text: string; wrong: boolean } | null>(null);
  const [byKeyboard, setByKeyboard] = useState(false);
  const [boxes, setBoxes] = useState<{ selected: Box | null; hovered: Box | null }>({ selected: null, hovered: null });
  // What to select once the drawing catches up with an edit.
  const next = useRef<{ line: number; kind: PartRef["kind"]; rename: boolean } | null>(null);
  const ready = Boolean(editing?.ready);

  // Lines move when the code changes elsewhere. Keep hold of the same arrow.
  const source = editing?.source ?? "";
  const seen = useRef(source);
  useLayoutEffect(() => {
    if (seen.current === source) return;
    const changes = diffLines(seen.current, source);
    seen.current = source;
    setSelected((old) => {
      if (old?.kind !== "arrow") return old;
      const line = followLine(changes, old.line);
      return line === null ? null : line === old.line ? old : { kind: "arrow", line };
    });
  }, [source]);

  const busy = Boolean(mode || gesture);
  const onBusy = useRef(editing?.onBusy);
  useEffect(() => {
    onBusy.current = editing?.onBusy;
  });
  useEffect(() => {
    if (!busy) return;
    onBusy.current?.(true);
    return () => onBusy.current?.(false);
  }, [busy]);

  useLayoutEffect(() => {
    const root = viewport.current;
    if (!root) return;
    const measure = (ref: PartRef | null) => (ref ? boxOf(root, elementsOf(root, ref)) : null);
    setBoxes({ selected: measure(selected), hovered: measure(hovered) });
  }, [viewport, selected, hovered, svg, bounds, view]);

  useEffect(() => {
    const wanted = next.current;
    if (!ready || !wanted) return;
    next.current = null;
    const group = [...viewport.current!.querySelectorAll(`[data-source-line="${wanted.line}"]`)].find(
      (element) => partAt(element)?.kind === wanted.kind,
    );
    setSelected(group ? partAt(group) : null);
    setMode(group && wanted.rename ? { kind: "rename" } : null);
  }, [viewport, ready, svg]);

  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(null), 5000);
    return () => clearTimeout(timer);
  }, [notice]);

  const close = useCallback(() => {
    setSelected(null);
    setMode(null);
  }, []);

  /** `kind` says what to select on the changed line. Null keeps the selection as it is. */
  function apply(result: EditResult, kind: PartRef["kind"] | null, rename = false): boolean {
    if ("refused" in result) {
      setNotice({ text: result.refused, wrong: true });
      return false;
    }
    setNotice(null);
    setMode(null);
    if (result.source === editing!.source) return true;
    next.current = kind && { line: result.line, kind, rename };
    editing!.onEdit(result.source, result.line);
    viewport.current!.focus({ preventScroll: true });
    return true;
  }

  /** The part that lines lead to. Attributes have none of their own, so there it is what they belong to. */
  const joinedPart = (name: string) => (editing!.type === "chen" ? joinedShape(name) : name);

  function connect(from: string, to: string, arrow: string) {
    const result = connectParts(editing!.source, editing!.type, from, to, arrow);
    const madePart = "madePart" in result;
    // The words for a line in a Chen diagram were part of the choice.
    return apply(result, madePart ? "part" : "arrow", madePart || editing!.type !== "chen");
  }

  /** Connects two parts, and asks how when there is a choice. */
  function join(from: string, to: string, at: Point | null) {
    const kinds = arrowsBetween(editing!.source, editing!.type, from, to);
    if (kinds.length < 2) connect(from, to, kinds[0]?.code ?? "");
    else setMode({ kind: "connect", to, at });
  }

  function remove() {
    if (!editing || !ready || !selected) return;
    const { source, type } = editing;
    const line = Number(elementsOf(viewport.current!, selected)[0]?.getAttribute("data-source-line") ?? -1);
    const result = selected.kind === "arrow" ? deleteArrow(source, type, selected.line) : deletePart(source, type, selected.name, line);
    if (!apply(result, null) || "refused" in result) return;
    close();
    if (selected.kind === "part" && isNote(selected.name)) return;
    // Say so when more went than the one thing that was picked.
    const arrows = selected.kind === "part" ? result.arrows : 0;
    const list = [arrows && count(arrows, arrowWord(type)), result.attributes && count(result.attributes, "attribute"), result.notes && count(result.notes, "note")].filter(Boolean).join(" and ");
    const what = selected.kind === "part" ? (text ?? selected.name) : `the ${arrowWord(type)}`;
    if (list) setNotice({ text: `Deleted ${what} with ${list}. Undo brings it all back.`, wrong: false });
  }

  function moveMessageTo(line: number, slot: number) {
    const messages = messagesInOrder(viewport.current!);
    const at = messages.findIndex((message) => message.value === line);
    if (slot === at || slot === at + 1) return;
    const target = messages[slot] ?? messages.at(-1)!;
    apply(moveMessage(editing!.source, line, target.value, messages[slot] ? "before" : "after"), "arrow");
  }

  function moveParticipantTo(name: string, slot: number) {
    const order = participantsInOrder(viewport.current!).map((participant) => participant.value);
    const at = order.indexOf(name);
    if (slot === at || slot === at + 1) return;
    order.splice(at, 1);
    order.splice(slot > at ? slot - 1 : slot, 0, name);
    apply(orderParticipants(editing!.source, order, name), "part");
  }

  function move(step: -1 | 1) {
    const root = viewport.current!;
    const slotAfter = (at: number) => (step < 0 ? at - 1 : at + 2);
    if (selected?.kind === "arrow") {
      const messages = messagesInOrder(root);
      const at = messages.findIndex((message) => message.value === selected.line);
      const slot = slotAfter(at);
      if (slot < 0 || slot > messages.length) return;
      // Going down one step means landing after the neighbour, in its block.
      const neighbour = messages[at + step]!.value;
      apply(moveMessage(editing!.source, selected.line, neighbour, step < 0 ? "before" : "after"), "arrow");
    } else if (selected) {
      const order = participantsInOrder(root).map((participant) => participant.value);
      const slot = slotAfter(order.indexOf(selected.name));
      if (slot >= 0 && slot <= order.length) moveParticipantTo(selected.name, slot);
    }
  }

  /** Decides what dragging from here does. Null leaves the drag to panning. */
  function startGesture(target: EventTarget | null, at: Point): Gesture | null {
    if (!ready) return null;
    const handle = (target as Element | null)?.closest?.<HTMLElement>("[data-connect-from]");
    if (handle) return { kind: "connect", from: handle.dataset.connectFrom!, to: null, at };
    if (editing!.type !== "sequence") return null;
    const ref = partAt(target);
    if (ref?.kind === "arrow") return { kind: "message", line: ref.line, slot: -1 };
    const isHead = (target as Element).closest(".participant");
    return ref?.kind === "part" && isHead ? { kind: "participant", name: ref.name, slot: -1 } : null;
  }

  function moveGesture(current: Gesture, at: Point, client: Point) {
    const root = viewport.current!;
    if (current.kind === "message") {
      setGesture({ ...current, slot: slotAt(messagesInOrder(root), at.y, "y") });
    } else if (current.kind === "participant") {
      setGesture({ ...current, slot: slotAt(participantsInOrder(root), at.x, "x") });
    } else {
      let to: string | null = null;
      for (const element of document.elementsFromPoint(client.x, client.y)) {
        const ref = root.contains(element) ? partAt(element) : null;
        if (ref?.kind === "part") {
          to = joinedPart(ref.name);
          break;
        }
      }
      if (!to && editing!.type === "sequence") {
        // Lifelines are thin, so near one is close enough.
        to = participantsInOrder(root).find(({ box }) => Math.abs(middle(box).x - at.x) < 24)?.value ?? null;
      }
      setGesture({ ...current, to: to === current.from ? null : to, at });
    }
  }

  function endGesture() {
    const done = gesture;
    setGesture(null);
    if (!done || !ready) return;
    if (done.kind === "message") moveMessageTo(done.line, done.slot);
    else if (done.kind === "participant") moveParticipantTo(done.name, done.slot);
    else if (done.to) {
      setByKeyboard(false);
      setSelected({ kind: "part", name: done.from });
      join(done.from, done.to, done.at);
    }
  }

  function select(ref: PartRef | null, options: { rename?: boolean; keyboard?: boolean } = {}) {
    // A choice made by hand comes before what an earlier edit was about to select.
    next.current = null;
    setByKeyboard(Boolean(options.keyboard));
    setSelected(ref);
    setMode(ref && options.rename ? { kind: "rename" } : null);
  }

  const text =
    !editing || !selected
      ? null
      : selected.kind === "arrow"
        ? arrowLabel(editing.source, editing.type, selected.line)
        : partName(editing.source, editing.type, selected.name);

  const canConnect = (ref: PartRef) => ref.kind === "part" && arrowsFor(editing!.type).length > 0 && joinedPart(ref.name) === ref.name;
  const handleFor = hovered?.kind === "part" ? hovered : selected?.kind === "part" ? selected : null;
  const handleBox = handleFor === hovered ? boxes.hovered : boxes.selected;
  const showHandle = ready && handleFor && handleBox && !gesture && !mode && canConnect(handleFor);

  const row = editing?.type === "sequence" && selected?.kind === "part" && viewport.current ? participantsInOrder(viewport.current) : [];
  const rowTop = Math.min(boxes.selected?.top ?? 0, ...row.map((participant) => participant.box.top));

  const kinds = editing?.type === "chen" && selected ? chenKinds(editing.source, selected) : null;
  const layer = editing && (
    <>
      {showHandle && (
        <span
          className="connect-handle"
          data-connect-from={handleFor.name}
          title="Drag to connect"
          style={{ left: handleBox.left + handleBox.width, top: handleBox.top + handleBox.height / 2 }}
        >
          <svg viewBox="0 0 20 20" aria-hidden="true">
            <path d="M4 10h11M11 6l4 4-4 4" />
          </svg>
        </span>
      )}
      {gesture && <GestureMark gesture={gesture} viewport={viewport.current!} />}
      {ready && selected && boxes.selected && !gesture && (text !== null || kinds || selected.kind === "part") && (
        <EditLayer
          type={editing.type}
          selected={selected}
          box={boxes.selected}
          rowTop={rowTop}
          bounds={bounds}
          mode={mode}
          text={text}
          colour={colourOf(editing.source, editing.type, selected)}
          targets={viewport.current ? partNames(viewport.current).filter((name) => joinedPart(name) === name) : []}
          arrows={mode?.kind === "connect" && mode.to && selected.kind === "part" ? arrowsBetween(editing.source, editing.type, selected.name, mode.to) : []}
          canConnect={canConnect(selected)}
          kinds={kinds}
          byKeyboard={byKeyboard}
          onMode={(value) => {
            setMode(value);
            if (!value) viewport.current!.focus({ preventScroll: true });
          }}
          onRename={(value) =>
            selected.kind === "arrow"
              ? apply(setArrowLabel(editing.source, editing.type, selected.line, value), "arrow")
              : apply(renamePart(editing.source, editing.type, selected.name, value), "part")
          }
          onTarget={(to) => selected.kind === "part" && join(selected.name, to, null)}
          onConnect={(to, arrow) => selected.kind === "part" && connect(selected.name, to, arrow)}
          onKind={(code) => apply(setChenKind(editing.source, selected, code), null)}
          onAttribute={(words) => selected.kind === "part" && apply(addAttribute(editing.source, selected.name, words), null)}
          onMove={move}
          onColour={(colour) => apply(setColour(editing.source, editing.type, selected, colour), selected.kind === "arrow" ? "arrow" : null)}
          onNote={(words) => apply(addNote(editing.source, editing.type, selected, words), null)}
          onDelete={remove}
          onClose={() => {
            close();
            viewport.current!.focus({ preventScroll: true });
          }}
        />
      )}
      <div role="alert">{notice?.wrong && <p className="sheet-notice">{notice.text}</p>}</div>
      <div role="status">{notice && !notice.wrong && <p className="sheet-notice is-done">{notice.text}</p>}</div>
    </>
  );

  return {
    layer,
    selected,
    select,
    remove,
    close,
    hover: (ref: PartRef | null) => setHovered((old) => (sameRef(old, ref) ? old : ref)),
    startGesture,
    moveGesture,
    endGesture,
    cancelGesture: () => setGesture(null),
  };
}

/** Shows where a drag would land. */
function GestureMark({ gesture, viewport }: { gesture: Gesture; viewport: HTMLElement }) {
  if (gesture.kind === "connect") {
    const from = boxOf(viewport, elementsOf(viewport, { kind: "part", name: gesture.from }));
    const to = gesture.to ? boxOf(viewport, elementsOf(viewport, { kind: "part", name: gesture.to })) : null;
    if (!from) return null;
    const start = middle(from);
    return (
      <>
        <svg className="connect-line" aria-hidden="true">
          <line x1={start.x} y1={start.y} x2={gesture.at.x} y2={gesture.at.y} />
          <circle cx={gesture.at.x} cy={gesture.at.y} r="4" />
        </svg>
        {to && <div className="connect-target" style={to} />}
      </>
    );
  }
  if (gesture.slot < 0) return null;
  const across = gesture.kind === "message";
  const items = across ? messagesInOrder(viewport) : participantsInOrder(viewport);
  const before = items[gesture.slot - 1]?.box;
  const after = items[gesture.slot]?.box;
  const people = participantsInOrder(viewport).map((participant) => participant.box);
  const left = Math.min(...people.map((box) => box.left));
  const right = Math.max(...people.map((box) => box.left + box.width));
  if (across) {
    const top = before && after ? (before.top + before.height + after.top) / 2 : after ? after.top - 5 : before!.top + before!.height + 5;
    return <div className="drop-mark" style={{ left, top, width: right - left, height: 2 }} />;
  }
  const x = before && after ? (before.left + before.width + after.left) / 2 : after ? after.left - 10 : before!.left + before!.width + 10;
  const box = (after ?? before)!;
  return <div className="drop-mark" style={{ left: x, top: box.top - 12, width: 2, height: box.height + 24 }} />;
}
