/**
 * The PlantUML engine is built for browsers, but it only needs a handful of DOM
 * calls to assemble an SVG. This provides those calls and nothing else, so the
 * engine can run in a Node worker with no way to reach the network.
 */

const escapeText = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const escapeAttribute = (s: string) => escapeText(s).replace(/"/g, "&quot;");

export interface TextBox {
  width: number;
  ascent: number;
  descent: number;
}
export type MeasureText = (font: string, text: string) => TextBox;

class MiniNode {
  parentNode: MiniElement | null = null;
  ownerDocument: MiniDocument;
  constructor(ownerDocument: MiniDocument) {
    this.ownerDocument = ownerDocument;
  }
  serialize(): string {
    return "";
  }
  get textContent(): string {
    return "";
  }
}

class MiniText extends MiniNode {
  data: string;
  constructor(doc: MiniDocument, data: string) {
    super(doc);
    this.data = data;
  }
  override serialize() {
    return escapeText(this.data);
  }
  override get textContent() {
    return this.data;
  }
}

class MiniInstruction extends MiniNode {
  target: string;
  data: string;
  constructor(doc: MiniDocument, target: string, data: string) {
    super(doc);
    this.target = target;
    this.data = data;
  }
  override serialize() {
    return `<?${this.target} ${this.data}?>`;
  }
}

export class MiniElement extends MiniNode {
  readonly tagName: string;
  readonly attributes = new Map<string, string>();
  readonly style: Record<string, string> = {};
  childNodes: MiniNode[] = [];

  constructor(doc: MiniDocument, tagName: string) {
    super(doc);
    this.tagName = tagName;
  }
  get firstChild(): MiniNode | null {
    return this.childNodes[0] ?? null;
  }
  setAttribute(name: string, value: unknown) {
    this.attributes.set(name, String(value));
  }
  setAttributeNS(_ns: string | null, name: string, value: unknown) {
    this.setAttribute(name, value);
  }
  getAttribute(name: string): string | null {
    return this.attributes.get(name) ?? null;
  }
  appendChild<T extends MiniNode>(node: T): T {
    node.parentNode?.removeChild(node);
    node.parentNode = this;
    this.childNodes.push(node);
    return node;
  }
  insertBefore<T extends MiniNode>(node: T, before: MiniNode | null): T {
    node.parentNode?.removeChild(node);
    const at = before ? this.childNodes.indexOf(before) : -1;
    node.parentNode = this;
    this.childNodes.splice(at < 0 ? this.childNodes.length : at, 0, node);
    return node;
  }
  removeChild<T extends MiniNode>(node: T): T {
    this.childNodes = this.childNodes.filter((child) => child !== node);
    node.parentNode = null;
    return node;
  }
  override get textContent(): string {
    return this.childNodes.map((child) => child.textContent).join("");
  }
  override set textContent(value: string) {
    this.childNodes = [];
    if (value) this.appendChild(new MiniText(this.ownerDocument, String(value)));
  }
  /** This element's font in CSS shorthand. */
  #font() {
    const size = Number.parseFloat(this.getAttribute("font-size") ?? "") || 12;
    const style = this.getAttribute("font-style") ?? "normal";
    const weight = this.getAttribute("font-weight") ?? "normal";
    return `${style} ${weight} ${size}px ${this.getAttribute("font-family") ?? "sans-serif"}`;
  }
  getBBox() {
    const box = this.ownerDocument.measure(this.#font(), this.textContent);
    return { x: 0, y: -box.ascent, width: box.width, height: box.ascent + box.descent };
  }
  override serialize(): string {
    let attributes = "";
    for (const [name, value] of this.attributes) {
      attributes += ` ${name}="${escapeAttribute(value)}"`;
    }
    // Fixes each text at the width it was laid out with, so it still fits its
    // box on a device that lacks the font.
    if (this.tagName === "text" && this.textContent.trim() && !this.attributes.has("textLength")) {
      const { width } = this.ownerDocument.measure(this.#font(), this.textContent);
      attributes += ` textLength="${width.toFixed(2)}" lengthAdjust="spacingAndGlyphs"`;
    }
    const inner = this.childNodes.map((child) => child.serialize()).join("");
    return inner
      ? `<${this.tagName}${attributes}>${inner}</${this.tagName}>`
      : `<${this.tagName}${attributes}/>`;
  }
}

/** Takes the place of <head>. Script tags are refused at once, so nothing loads. */
class MiniHead extends MiniElement {
  override appendChild<T extends MiniNode>(node: T): T {
    const script = node as unknown as { tagName?: string; onerror?: () => void };
    if (script.tagName === "script") {
      queueMicrotask(() => script.onerror?.());
      return node;
    }
    return super.appendChild(node);
  }
}

export class MiniDocument {
  readonly measure: MeasureText;
  readonly head = new MiniHead(this, "head");
  readonly body = new MiniElement(this, "body");

  constructor(measure: MeasureText) {
    this.measure = measure;
  }
  createElement(name: string): unknown {
    if (name !== "canvas") return new MiniElement(this, name);
    const { measure } = this;
    return {
      getContext: () => ({
        font: "12px sans-serif",
        measureText(text: string) {
          const box = measure(this.font, String(text));
          return {
            width: box.width,
            fontBoundingBoxAscent: box.ascent,
            fontBoundingBoxDescent: box.descent,
            actualBoundingBoxAscent: box.ascent,
            actualBoundingBoxDescent: box.descent,
          };
        },
      }),
    };
  }
  createElementNS(_ns: string, name: string) {
    return new MiniElement(this, name);
  }
  createTextNode(data: string) {
    return new MiniText(this, data);
  }
  createProcessingInstruction(target: string, data: string) {
    return new MiniInstruction(this, target, data);
  }
  importNode<T>(node: T): T {
    return node;
  }
  getElementById() {
    return null;
  }
}

export class MiniSerializer {
  serializeToString(node: MiniNode) {
    return node.serialize();
  }
}
