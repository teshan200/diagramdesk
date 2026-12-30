import { azureServices, fullName, missingIncludes } from "./azure.ts";
import { c4Level, type C4Level } from "./c4.ts";
import { blockAround, chenStrokes, marksFor, readChen, shapesIn } from "./chen.ts";
import { detectType, type DiagramType } from "./detect.ts";
import { arrowsFor } from "./edit.ts";
import { codeLines, readDeclaration, scanLine } from "./scan.ts";
import { endsOf } from "./shape.ts";

/** What the code editor offers while someone types. */

export interface Suggestion {
  /** What the list shows. */
  text: string;
  detail?: string;
  /** What goes into the code, when that is more than the text. */
  insert?: string;
  /** Where the cursor lands in `insert`. At its end when left out. */
  cursor?: number;
  /** `!include` lines that have to come with it. */
  needs?: string[];
}
export interface Suggestions {
  /** Column where the word being typed starts. */
  from: number;
  options: Suggestion[];
}

/** `^` marks where the cursor goes. */
function block(text: string, detail: string, template: string): Suggestion {
  return { text, detail, insert: template.replace("^", ""), cursor: template.indexOf("^") };
}
/** A word that something always follows. */
const word = (text: string, detail: string): Suggestion => ({ text, detail, insert: `${text} ` });

const group = (text: string, detail: string) => block(text, detail, `${text} ^\nend`);
const body = (text: string, detail: string) => block(text, detail, `${text} ^ {\n}`);

const common: Suggestion[] = [
  word("title", "Heading above the drawing"),
  block("legend", "Box with an explanation", "legend\n  ^\nend legend"),
  word("skinparam", "Setting for the look"),
];
const boxes: Suggestion[] = [
  word("component", "Box with a component mark"),
  word("interface", "Small circle"),
  word("database", "Cylinder"),
  word("queue", "Lying cylinder"),
  word("actor", "Stick figure"),
  word("artifact", "Box with a page mark"),
  body("package", "Folder around other parts"),
  body("node", "3D box around other parts"),
  body("cloud", "Cloud around other parts"),
  body("frame", "Frame around other parts"),
];
const direction: Suggestion = { text: "left to right direction", detail: "Lay out sideways" };

const starts: Record<DiagramType, Suggestion[]> = {
  sequence: [
    word("participant", "Box"),
    word("actor", "Stick figure"),
    word("database", "Cylinder"),
    word("boundary", "Boundary mark"),
    word("control", "Control mark"),
    word("entity", "Entity mark"),
    word("collections", "Stacked boxes"),
    word("queue", "Lying cylinder"),
    word("activate", "Start a bar on a lifeline"),
    word("deactivate", "End the bar"),
    word("destroy", "End the lifeline"),
    group("alt", "One case or another"),
    group("opt", "Only sometimes"),
    group("loop", "Repeat"),
    group("par", "At the same time"),
    group("break", "Stop here instead"),
    group("critical", "Without interruption"),
    group("group", "Frame with a name"),
    word("note", "Note"),
    { text: "autonumber", detail: "Number the messages" },
    { text: "hide footbox", detail: "Leave out the bottom row" },
  ],
  class: [
    body("class", "Class"),
    body("abstract class", "Abstract class"),
    body("interface", "Interface"),
    body("enum", "List of values"),
    body("package", "Folder around classes"),
    word("note", "Note"),
    { text: "hide empty members", detail: "Leave out empty boxes" },
    { text: "hide circle", detail: "Leave out the letter marks" },
    direction,
  ],
  state: [word("state", "State"), word("note", "Note"), direction],
  activity: [
    { text: "start", detail: "First dot" },
    { text: "stop", detail: "Last dot, with a ring" },
    { text: "end", detail: "Last dot, crossed" },
    block("if", "Choice", "if (^) then (yes)\nelse (no)\nendif"),
    block("while", "Repeat while true", "while (^)\nendwhile"),
    block("repeat", "Repeat until done", "repeat\n  :^;\nrepeat while (again?)"),
    block("fork", "At the same time", "fork\n  :^;\nfork again\nend fork"),
    block("partition", "Frame with a name", "partition ^ {\n}"),
  ],
  component: [...boxes, word("note", "Note"), direction],
  usecase: [
    word("actor", "Stick figure"),
    word("usecase", "Oval"),
    body("rectangle", "Border around use cases"),
    body("package", "Folder around use cases"),
    word("note", "Note"),
    direction,
  ],
  er: [body("entity", "Table"), word("note", "Note"), direction],
  chen: [body("entity", "Box with attributes"), body("relationship", "Diamond between boxes"), direction],
  c4: [],
  azure: [body("rectangle", "Border around parts"), ...boxes, word("note", "Note"), direction],
  mindmap: [],
  other: [],
};

const call = (text: string, detail: string, rest = ', ""') => block(text, detail, `${text}(^${rest})`);
/** A C4 sheet only knows the parts of the file it includes. */
function c4Words(level: C4Level): Suggestion[] {
  const kinds = (name: string, what: string) => [
    call(name, what),
    call(`${name}Db`, `${what}, drawn as a cylinder`),
    call(`${name}Queue`, `${what}, drawn as a queue`),
    call(`${name}_Ext`, `${what} of someone else`),
  ];
  return [
    call("Rel", "Arrow with a label", ', , ""'),
    call("BiRel", "Arrow both ways", ', , ""'),
    call("Person", "Person"),
    call("Person_Ext", "Person from outside"),
    ...kinds("System", "System"),
    ...(level === "context" ? [] : kinds("Container", "App or store in a system")),
    ...(level === "component" ? kinds("Component", "Part of a container") : []),
    ...(level === "deployment" ? [block("Deployment_Node", "Server or device", 'Deployment_Node(^, "") {\n}')] : []),
    block("System_Boundary", "Border around parts", 'System_Boundary(^, "") {\n}'),
    word("note", "Note"),
    { text: "LAYOUT_LEFT_RIGHT()", detail: "Lay out sideways" },
    { text: "SHOW_LEGEND()", detail: "Explain the colours" },
  ];
}
const c4Files = ["Context", "Container", "Component", "Deployment", "Dynamic", "Sequence"].map((name) => ({ text: `!include <C4/C4_${name}>`, detail: "C4 diagram" }));
/** Azure icons whose name, or a word in it, starts with what is typed. */
function azureWords(source: string, typed: string): Suggestion[] {
  const byWord = typed.length > 2 ? matching(azureServices, typed, ({ label }) => [label]) : [];
  const found = [...matching(azureServices, typed, ({ name }) => [name]), ...byWord];
  return [...new Set(found)].map((service) => ({
    ...call(service.name, `${service.label}, ${service.folder}`, `, "${service.label}", "${fullName(service)}"`),
    needs: missingIncludes(source, service),
  }));
}
/** An empty sheet could become anything, so offer the words that decide its kind. */
const anything: Suggestion[] = [
  ...starts.sequence.slice(0, 2),
  body("class", "Class diagram"),
  body("entity", "ER diagram"),
  word("state", "State diagram"),
  word("usecase", "Use case diagram"),
  word("component", "Component diagram"),
  { text: "start", detail: "Activity diagram" },
  ...common,
];

/** Words that belong inside something still open, with what opens and closes it. */
const inside: Partial<Record<DiagramType, [Suggestion, opens: RegExp, closes: RegExp][]>> = {
  sequence: [
    [word("else", "Other case"), /^\s*(?:alt|par)\b/i, /^\s*end\s*$/i],
    [{ text: "end", detail: "Close the frame" }, /^\s*(?:alt|opt|loop|par|break|critical|group)\b/i, /^\s*end\s*$/i],
  ],
  activity: [
    [block("else", "Other case", "else (^)"), /^\s*if\b/i, /^\s*endif\b/i],
    [block("elseif", "Another choice", "elseif (^) then (yes)"), /^\s*if\b/i, /^\s*endif\b/i],
    [{ text: "endif", detail: "Close the choice" }, /^\s*if\b/i, /^\s*endif\b/i],
    [{ text: "fork again", detail: "One more branch" }, /^\s*fork\s*$/i, /^\s*end\s?(?:fork|merge)\b/i],
  ],
};

const themes =
  "plain amiga blueprint bluegray carbon-gray cerulean cerulean-outline crt-amber crt-green cyborg hacker lightgray mars materia metal mimeograph minty mono reddress-lightblue sandstone silver sketchy sketchy-outline spacelab superhero toy united vibrant".split(" ");
const colours =
  "LightYellow LightBlue LightGreen LightGray LightPink LightSalmon LightCyan Lavender Beige Wheat Gold Orange Coral Tomato Pink Plum Violet Thistle SkyBlue SteelBlue Turquoise Teal PaleGreen Olive Tan Silver Gray White Red Green Blue".split(" ");
const settings: Suggestion[] = [
  { text: "backgroundColor", detail: "Colour of the paper", insert: "backgroundColor #" },
  { text: "defaultFontSize", detail: "Size of the text", insert: "defaultFontSize 14" },
  { text: "roundCorner", detail: "Rounder boxes", insert: "roundCorner 12" },
  { text: "linetype ortho", detail: "Straight lines with corners" },
  { text: "linetype polyline", detail: "Straight lines" },
  { text: "nodesep", detail: "Space between neighbours", insert: "nodesep 60" },
  { text: "ranksep", detail: "Space between rows", insert: "ranksep 60" },
  { text: "shadowing true", detail: "Shadows" },
  { text: "monochrome true", detail: "Black and white" },
  { text: "handwritten true", detail: "Wobbly lines" },
];

interface Part {
  id: string;
  /** As other lines must write it: `Desk`, `[Logger]` or `"Web App"`. */
  raw: string;
  label: string | null;
}

/** Every part that lines other than this one declare or connect, in order. */
function partsIn(lines: string[], code: boolean[], type: DiagramType, skip: number): Part[] {
  const parts = new Map<string, Part>();
  for (const [i, line] of lines.entries()) {
    if (i === skip || !code[i]) continue;
    const declared = readDeclaration(line, type);
    if (declared) parts.set(declared.id.text, { id: declared.id.text, raw: declared.id.raw, label: declared.label?.text ?? null });
    else if (scanLine(line, type).hasArrow) {
      for (const { text, raw } of endsOf(line, type)) if (!parts.has(text)) parts.set(text, { id: text, raw, label: null });
    }
  }
  return [...parts.values()];
}

/** Words that start with what is typed come first, then those with a later word that does. */
function matching<T>(items: T[], typed: string, words: (item: T) => (string | null | undefined)[]): T[] {
  const wanted = typed.toLowerCase();
  const rank = (item: T) => {
    const texts = words(item).flatMap((text) => (text ? [text.toLowerCase()] : []));
    if (texts.some((text) => text.startsWith(wanted))) return 0;
    return texts.some((text) => text.split(/[^\p{L}\p{N}]+/u).some((part) => part.startsWith(wanted))) ? 1 : 2;
  };
  return [0, 1].flatMap((wantedRank) => items.filter((item) => rank(item) === wantedRank));
}

/**
 * Suggestions for the cursor at this line and column, both counted from 0.
 * `asked` is true when someone pressed the shortcut instead of just typing.
 */
export function suggest(source: string, line: number, column: number, asked = false): Suggestions | null {
  const lines = source.split("\n");
  const text = lines[line] ?? "";
  // In the middle of a word there is nothing to finish.
  if (/^[\p{L}\p{N}_]/u.test(text.slice(column))) return null;
  const typed = text.slice(0, column);

  const answer = (from: number, options: Suggestion[]): Suggestions | null => {
    const word = typed.slice(from);
    // A finished word needs no list, and Enter should then start a new line.
    if (!asked && options.some((option) => option.text === word)) return null;
    return options.length ? { from, options } : null;
  };
  const choose = (pattern: RegExp, options: Suggestion[]) => {
    const found = pattern.exec(typed)!;
    const word = found[1]!;
    return answer(typed.length - word.length, matching(options, word, (option) => [option.text]));
  };

  const others = lines.map((other, i) => (i === line ? "" : other));
  const kind = /^[ \t]*@start(\w+)/m.exec(others.join("\n"))?.[1]?.toLowerCase();
  const isBlank = asked && !source.trim();
  if (isBlank || /^\s*@\w*$/.test(typed)) {
    const options = kind
      ? [{ text: `@end${kind}`, detail: "Last line" }]
      : [block("@startuml", "Most diagrams", "@startuml\n^\n@enduml"), block("@startchen", "ER diagram, Chen style", "@startchen\nentity ^ {\n}\n@endchen"), block("@startmindmap", "Mind map", "@startmindmap\n* ^\n@endmindmap")];
    return choose(/(@?\w*)$/, options);
  }

  const code = codeLines(lines.with(line, ""));
  const isChen = kind === "chen";
  const isText = isChen ? readChen(others).quiet.has(line) : !code[line];
  if (isText || /^\s*['*+]/.test(typed)) return null;
  if (/^\s*!\w*$/.test(typed)) return choose(/(!\w*)$/, [word("!theme", "Ready-made look"), ...c4Files, { text: "!include <azure/AzureCommon>", detail: "Azure icons" }]);
  if (/^\s*!theme\s+[\w-]*$/.test(typed)) return choose(/([\w-]*)$/, themes.map((name) => ({ text: name })));
  if (kind && kind !== "uml" && !isChen) return null;

  const detected = detectType(others.join("\n"));
  const type = detected === "other" ? "sequence" : detected;
  const around = isChen ? blockAround(others, line) : null;
  if (/^\s*skinparam\s+\w*$/i.test(typed)) return around ? null : choose(/(\w*)$/, settings);
  if (isChen) return inChen();

  const scanned = scanLine(typed, type);
  if (scanned.labelAt !== null) return null;
  if (/#\w*$/.test(typed)) {
    const allowed = /\[[^\]]*#\w*$/.test(typed) || /^\s*skinparam\s/i.test(typed) || readDeclaration(typed, type);
    return allowed ? choose(/(#\w*)$/, colours.map((name) => ({ text: `#${name}` }))) : null;
  }
  if (type === "activity") return atStart();

  if (/^\s*note\s+(?:\w+\s*)?$/i.test(typed) && !/\b(?:of|over|link)\s*$/i.test(typed)) {
    const places =
      type === "sequence"
        ? [word("over", "On a lifeline"), word("left of", "Beside a lifeline"), word("right of", "Beside a lifeline"), block("left", "Beside the message above", "left : ^"), block("right", "Beside the message above", "right : ^")]
        : [word("right of", "Beside a part"), word("left of", "Beside a part"), word("top of", "Above a part"), word("bottom of", "Below a part"), block("on link", "On the arrow above", "on link : ^")];
    return choose(/note\s+(.*)$/i, places);
  }

  const parts = partsIn(lines, code, type, line);
  if (type === "c4") {
    // The first two places of an arrow hold names. The rest is up to the writer.
    const place = /^\s*(?:(?:Bi)?Rel|Lay)\w*\(\s*(?:[\p{L}\p{N}_]+\s*,\s*)?([\p{L}\p{N}_]*)$/u.exec(typed);
    if (place) return answer(typed.length - place[1]!.length, matching(parts, place[1]!, (part) => [part.id, part.label]).map((part) => ({ text: part.raw, detail: part.label ?? undefined })));
    return /^\s*\w*$/.test(typed) ? atStart() : null;
  }
  const hold: Suggestion[] = type === "state" ? [{ text: "[*]", detail: "Start or end" }] : [];
  const names = (from: number, extra: Suggestion[] = []) => {
    // `[Rain`, `(Return a` and `"Web` are names that are not closed yet.
    const word = typed.slice(from);
    const open = /^["[(]/.exec(word)?.[0];
    const bare = open ? word.slice(1) : word;
    const found = matching(parts, bare, (part) => [part.id, part.label])
      .filter((part) => !open || part.raw.startsWith(open))
      .map((part): Suggestion => ({ text: part.raw, detail: part.label ?? undefined }));
    const rest = [...hold, ...extra].filter((option) => option.text.toLowerCase().startsWith(word.toLowerCase()));
    return answer(from, [...found, ...rest]);
  };
  const unfinished = /(?:^|[\s\-.>])("[^"]*|\[[^\]]*|\([^()]*|[\p{L}\p{N}_]*)$/u.exec(typed);
  const from = unfinished ? typed.length - unfinished[1]!.length : -1;
  const before = typed.slice(0, Math.max(0, from));

  if (from >= 0 && !before.trim()) return atStart();

  // After a name comes an arrow.
  const arrow = /^(.*[\s\])"])([-.<>|*o}{=]*)$/.exec(typed);
  if (arrow) {
    const lead = scanLine(arrow[1]!, type);
    const [first, second] = lead.names;
    // `[Stock]` alone makes a part, but it is also how other lines refer to it.
    const isNew = readDeclaration(arrow[1]!, type) && !/^[[(:]/.test(first?.raw ?? "");
    const isPart = first && !second && !lead.hasArrow && !isNew && parts.some((part) => part.id === first.text);
    if (isPart) {
      const start = arrow[1]!.length;
      return answer(
        start,
        arrowsFor(type)
          .filter(({ code: drawn }) => drawn.startsWith(arrow[2]!))
          .map(({ label, code: drawn }) => ({ text: drawn, detail: label, insert: `${drawn} ` })),
      );
    }
  }
  if (from < 0) return null;

  // After an arrow comes a name. A count such as "2" may stand between them.
  const lead = scanLine(before, type);
  const after = lead.arrowAt === null ? [] : lead.names.filter((name) => name.start > lead.arrowAt!);
  const ready = lead.hasArrow && (after.length === 0 || (type === "class" && after.length === 1 && after[0]!.raw.startsWith('"')));
  if (ready && (asked || /[\s>|{o*]$/.test(before))) return names(from);

  if (/^\s*(?:activate|deactivate|destroy)\s+$/i.test(before) || /^\s*note\s+(?:(?:left|right|top|bottom)\s+of|over)\s+(?:.*,\s*)?$/i.test(before)) {
    return names(from);
  }
  return null;

  /** Inside a block come attributes, with names only the writer knows. Below it, names that stand further up can be joined. */
  function inChen(): Suggestions | null {
    const declared = /^\s*(entity|relationship)\s+\S/.exec(typed)?.[1] as "entity" | "relationship" | undefined;
    if (/\S\s*<{1,2}\w*$/.test(typed)) {
      const kind = declared ?? (around ? "attribute" : null);
      return kind && choose(/(<{1,2}\w*)$/, marksFor(kind));
    }
    if (/\S\s+#\w*$/.test(typed)) return choose(/(#\w*)$/, colours.map((name) => ({ text: `#${name}` })));
    if (around) return null;
    const shapes = shapesIn(others).filter((shape) => shape.line < line);
    const start = /^\s*([\p{L}\p{N}_.]*)$/u.exec(typed);
    const named = (list: typeof shapes, word: string) =>
      matching(list, word, (shape) => [shape.name, shape.label]).map((shape): Suggestion => ({ text: shape.name, detail: shape.label ?? undefined }));
    if (start) {
      const word = start[1]!;
      if (!word && !asked) return null;
      const words = [...starts.chen, ...common].filter((option) => option.text.toLowerCase().startsWith(word.toLowerCase()));
      return answer(typed.length - word.length, [...named(shapes, word), ...words]);
    }
    const [, name = "", stroke = "", rest = null] = /^\s*([\p{L}\p{N}_.]+)\s+([-=]\S*)?(?:\s+(.*))?$/u.exec(typed) ?? [];
    const first = shapes.find((shape) => shape.name === name);
    if (!first) return null;
    if (rest === null) {
      const allowed = chenStrokes.filter(({ code: drawn }) => drawn.startsWith(stroke) && (first.kind === "entity" || !drawn.includes(">")));
      return answer(typed.length - stroke.length, allowed.map(({ label, code: drawn }) => ({ text: drawn, detail: label, insert: `${drawn} ` })));
    }
    const isSubtype = /[<>]/.test(stroke);
    const ends = shapes.filter((shape) => (isSubtype ? shape.kind === "entity" && shape !== first : shape.kind !== first.kind));
    const word = /(?:^|[{,]\s*)([\p{L}\p{N}_.]*)$/u.exec(rest)?.[1];
    if (word === undefined) return null;
    const splits = isSubtype && rest === word ? [block("d", "Only one of these kinds", "d { ^ }"), block("o", "Several of these kinds", "o { ^ }")] : [];
    return answer(typed.length - word.length, [...named(ends, word), ...splits.filter((option) => option.text.startsWith(word))]);
  }

  /** At the start of a line anything can come: a word that begins something, or a name. */
  function atStart(): Suggestions | null {
    const start = /^\s*/.exec(typed)![0].length;
    const word = typed.slice(start);
    if (!word && !asked) return null;
    const isOpen = ([, opens, closes]: [Suggestion, RegExp, RegExp]) =>
      others.filter((other) => opens.test(other)).length > others.filter((other) => closes.test(other)).length ||
      others.slice(0, line).filter((other) => opens.test(other)).length > others.slice(0, line).filter((other) => closes.test(other)).length;
    const extra = (inside[type] ?? []).filter(isOpen).map(([option]) => option);
    const words = detected === "other" ? anything : [...extra, ...(type === "c4" ? c4Words(c4Level(others.join("\n"))) : starts[type]), ...common];
    const wanted = word.toLowerCase();
    const fitting = words.filter((option) => option.text.toLowerCase().startsWith(wanted));
    if (type === "activity" || type === "c4") return answer(start, fitting);
    const named = names(start);
    if (named === null && !asked && parts.some((part) => part.raw === word)) return null;
    const icons = type === "azure" && word ? azureWords(others.join("\n"), word) : [];
    return answer(start, [...(named?.options ?? []), ...fitting, ...icons]);
  }
}
