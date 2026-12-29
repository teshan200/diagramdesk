import { clashesIn, joinMerged, merge, type Clash, type Merged } from "@diagramdesk/puml";
import type { SavedSheet } from "./storage.ts";

export interface SheetState extends SavedSheet {
  id: string;
  revision: number;
}

export type LinkStatus =
  | { kind: "saved" | "saving" | "offline" | "clash" }
  /** The code cannot be saved as it is. */
  | { kind: "refused"; message: string }
  /** Sharing is over. What is on screen stays there. */
  | { kind: "ended"; message: string };

export const MAX_SHARED_BYTES = 100 * 1024;
export const TOO_LONG = "Too long to share. The limit is 100 KB of code.";
export const isTooLong = (source: string) => new TextEncoder().encode(source).length > MAX_SHARED_BYTES;

const SIGNED_OUT = "Signed out. Sign in in another tab to save";

const SAVE_DELAY = 500;
const RETRY_DELAY = 3000;
/** Room comes back when someone deletes diagrams, which takes a while. */
const FULL_DELAY = 30_000;
/** The server sends something every 25 seconds. Longer silence means a dead line. */
const SILENCE = 60_000;

interface Options {
  /** Address of the server's API, ending in "/". */
  api: string;
  canEdit: boolean;
  /** Stands in for the browser's fetch in tests. */
  fetch?: typeof fetch;
  sheet: SheetState;
  read(): SavedSheet;
  write(next: SavedSheet): void;
  onStatus(status: LinkStatus): void;
  onClash(clashes: Clash[]): void;
  onPeople(count: number): void;
}

/**
 * Keeps one open sheet and the server's copy the same. The server only accepts
 * a change made on top of its newest revision, so all merging happens here.
 */
export class SharedSheet {
  readonly #options: Options;
  readonly #url: string;
  readonly #fetch: typeof fetch;
  /** The newest server copy that this sheet already includes. */
  #base: SheetState;
  #waiting: SheetState | null = null;
  #clash: { remote: SheetState; name: string; merged: Merged } | null = null;
  #held = false;
  #sending = false;
  #refused: string | null = null;
  #connected = true;
  #ended = false;
  #timer: ReturnType<typeof setTimeout> | undefined;
  readonly #stop = new AbortController();

  constructor(options: Options) {
    this.#options = options;
    this.#base = options.sheet;
    this.#fetch = options.fetch ?? ((input, init) => fetch(input, init));
    this.#url = `${options.api}sheets/${options.sheet.id}`;
    void this.#listen();
  }

  /** Call after every change on this side. */
  changed() {
    this.#refused = null;
    this.#schedule(SAVE_DELAY);
    this.#report();
  }

  get isSaved(): boolean {
    const { name, source } = this.#options.read();
    return name === this.#base.name && source === this.#base.source;
  }

  /** While someone drags or types a name, other people's changes wait. */
  hold(held: boolean) {
    this.#held = held;
    if (!held) this.#takeWaiting();
  }

  /** Takes in a newer server copy that arrived some other way than the live line. */
  catchUp(remote: SheetState) {
    this.#receive(remote);
    this.#report();
  }

  settle(choices: ("mine" | "theirs")[]) {
    const clash = this.#clash;
    if (!clash) return;
    this.#clash = null;
    this.#base = clash.remote;
    this.#options.write({ name: clash.name, source: joinMerged(clash.merged, choices) });
    this.#takeWaiting();
    this.#schedule(0);
    this.#report();
  }

  close() {
    this.#ended = true;
    clearTimeout(this.#timer);
    this.#stop.abort();
  }

  #end(message: string) {
    if (this.#ended) return;
    this.close();
    this.#options.onStatus({ kind: "ended", message });
  }

  #report() {
    if (this.#ended) return;
    const kind = this.#clash ? "clash" : !this.#connected ? "offline" : this.isSaved ? "saved" : "saving";
    this.#options.onStatus(this.#refused ? { kind: "refused", message: this.#refused } : { kind });
  }

  #schedule(delay: number) {
    clearTimeout(this.#timer);
    if (!this.#ended && this.#options.canEdit) this.#timer = setTimeout(() => void this.#save(), delay);
  }

  #receive(remote: SheetState) {
    if (remote.revision <= this.#base.revision) return;
    if (this.#sending || this.#held || this.#clash) {
      if (!this.#waiting || remote.revision > this.#waiting.revision) this.#waiting = remote;
      return;
    }
    const local = this.#options.read();
    const merged = merge(this.#base.source, local.source, remote.source);
    const name = local.name === this.#base.name ? remote.name : local.name;
    const clashes = clashesIn(merged);
    if (clashes.length) {
      this.#clash = { remote, name, merged };
      this.#options.onClash(clashes);
      return;
    }
    this.#base = remote;
    const source = joinMerged(merged);
    if (name !== local.name || source !== local.source) this.#options.write({ name, source });
    if (!this.isSaved) this.#schedule(SAVE_DELAY);
  }

  #takeWaiting() {
    if (this.#sending || this.#held || this.#clash) return;
    const remote = this.#waiting;
    this.#waiting = null;
    if (remote) this.#receive(remote);
    this.#report();
  }

  async #save() {
    // With a newer copy waiting, this one would only be turned away.
    if (this.#ended || this.#sending || this.#clash || this.#waiting || this.isSaved) return;
    const sent = this.#options.read();
    if (isTooLong(sent.source)) {
      this.#refused = TOO_LONG;
      return this.#report();
    }
    this.#sending = true;
    let retry: number | null = null;
    try {
      const response = await this.#fetch(this.#url, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: sent.name, source: sent.source, revision: this.#base.revision }),
        signal: this.#stop.signal,
      });
      const answer = await response.json();
      if (response.ok) {
        this.#base = { id: this.#base.id, ...sent, revision: answer.revision };
        this.#connected = true;
        this.#refused = null;
      } else if (response.status === 409) {
        this.#waiting = answer.sheet;
      } else if (response.status === 401) {
        this.#refused = SIGNED_OUT;
        retry = RETRY_DELAY;
      } else if (response.status === 403 || response.status === 404) {
        return this.#end(answer.error);
      } else if (response.status === 413 || response.status === 507) {
        this.#refused = answer.error;
        retry = FULL_DELAY;
      } else if (response.status === 429 || response.status >= 500) {
        retry = RETRY_DELAY;
      } else {
        this.#refused = answer.error;
      }
    } catch {
      if (this.#ended) return;
      this.#connected = false;
      retry = RETRY_DELAY;
    } finally {
      this.#sending = false;
    }
    this.#takeWaiting();
    // A save that got through clears any earlier refusal.
    if (retry !== null) this.#schedule(retry);
    else if (!this.#refused && !this.isSaved) this.#schedule(SAVE_DELAY);
  }

  async #listen() {
    while (!this.#ended) {
      try {
        const line = new AbortController();
        const response = await this.#fetch(`${this.#url}/events`, { signal: AbortSignal.any([this.#stop.signal, line.signal]) });
        if (response.status === 401 && this.#options.canEdit) this.#refused = SIGNED_OUT;
        else if ([401, 403, 404].includes(response.status)) return this.#end((await response.json()).error);
        if (response.ok && response.body) await this.#follow(response.body, () => line.abort());
      } catch {
        // The line dropped. Try again below.
      }
      if (this.#ended) return;
      this.#connected = false;
      this.#report();
      await new Promise((resolve) => setTimeout(resolve, RETRY_DELAY * (0.7 + Math.random() * 0.6)));
    }
  }

  async #follow(body: ReadableStream<Uint8Array>, cut: () => void) {
    const reader = body.pipeThrough(new TextDecoderStream() as ReadableWritablePair<string, Uint8Array>).getReader();
    let text = "";
    let silence = setTimeout(cut, SILENCE);
    try {
      for (;;) {
        const { value, done } = await reader.read();
        if (done || this.#ended) return;
        clearTimeout(silence);
        silence = setTimeout(cut, SILENCE);
        text += value;
        const events = text.split("\n\n");
        text = events.pop()!;
        for (const event of events) {
          const data = /^data: (.*)$/m.exec(event)?.[1];
          if (!data) continue;
          const news = JSON.parse(data);
          if (news.event === "removed") return this.#end(news.message);
          if (news.event === "people") this.#options.onPeople(news.count);
          if (news.event === "sheet") {
            // The server sends its copy first, so this also catches up after a gap.
            this.#connected = true;
            if (this.#refused === SIGNED_OUT) this.#refused = null;
            this.#receive(news.sheet);
            if (!this.isSaved) this.#schedule(SAVE_DELAY);
          }
          this.#report();
        }
      }
    } finally {
      clearTimeout(silence);
    }
  }
}
