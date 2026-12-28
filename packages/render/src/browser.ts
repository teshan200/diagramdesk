export type RenderResult = { svg: string } | { error: string };

interface Request {
  id: number;
  source: string;
  dark: boolean;
  done(result: RenderResult): void;
}

/**
 * Renders in a Web Worker and keeps only the newest waiting request, which is
 * what live typing needs. Superseded requests are dropped without a callback.
 */
export class BrowserRenderer {
  readonly #timeoutMs: number;
  readonly #createWorker: () => Worker;
  #worker: Worker | null = null;
  #ready = false;
  #active: Request | null = null;
  #waiting: Request | null = null;
  #timer: ReturnType<typeof setTimeout> | undefined;
  #nextId = 1;

  constructor(createWorker: () => Worker, { timeoutMs = 10_000 } = {}) {
    this.#createWorker = createWorker;
    this.#timeoutMs = timeoutMs;
    this.#start();
  }

  render(source: string, dark: boolean, done: (result: RenderResult) => void) {
    this.#waiting = { id: this.#nextId++, source, dark, done };
    this.#pump();
  }

  close() {
    this.#waiting = null;
    this.#stop();
  }

  #start() {
    const worker = this.#createWorker();
    this.#worker = worker;
    worker.onmessage = ({ data }: MessageEvent) => {
      if (worker !== this.#worker) return;
      if (data.ready) {
        this.#ready = true;
      } else if (this.#active?.id === data.id) {
        const { done } = this.#active!;
        clearTimeout(this.#timer);
        this.#active = null;
        // A newer edit is already waiting, so this drawing is out of date.
        if (!this.#waiting) done(data.svg === undefined ? { error: data.error } : { svg: data.svg });
      }
      this.#pump();
    };
    worker.onerror = (event) => {
      if (worker !== this.#worker) return;
      const failed = this.#active ?? this.#waiting;
      if (!this.#active) this.#waiting = null;
      this.#stop();
      failed?.done({ error: event.message || "The drawing engine could not start." });
    };
  }

  #stop() {
    clearTimeout(this.#timer);
    this.#worker?.terminate();
    this.#worker = null;
    this.#ready = false;
    this.#active = null;
  }

  #pump() {
    if (this.#active || !this.#waiting) return;
    if (!this.#worker) this.#start();
    if (!this.#ready) return;
    const request = this.#waiting;
    this.#waiting = null;
    this.#active = request;
    this.#timer = setTimeout(() => {
      this.#stop();
      const seconds = this.#timeoutMs / 1000;
      request.done({ error: `Stopped after ${seconds} seconds. This diagram is too large to draw live.` });
      this.#pump();
    }, this.#timeoutMs);
    this.#worker!.postMessage({ id: request.id, source: request.source, dark: request.dark });
  }
}
