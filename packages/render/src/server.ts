import { Worker } from "node:worker_threads";

export const MAX_SOURCE_BYTES = 100 * 1024;
const MAX_WAITING = 30;

export class RenderError extends Error {
  readonly reason: "too-large" | "timeout" | "busy" | "engine";
  constructor(reason: RenderError["reason"], message: string) {
    super(message);
    this.name = "RenderError";
    this.reason = reason;
  }
}

interface Job {
  id: number;
  source: string;
  dark: boolean;
  resolve(svg: string): void;
  reject(error: Error): void;
}

/**
 * Renders PlantUML to SVG one diagram at a time in a worker thread. A diagram
 * that runs too long takes its worker down with it, and the next gets a new one.
 */
export class ServerRenderer {
  readonly #timeoutMs: number;
  #worker: Worker | null = null;
  #ready = false;
  /** The first drawing is slow, because the engine and its libraries still have to warm up. */
  #isWarm = false;
  #queue: Job[] = [];
  #active: Job | null = null;
  #timer: NodeJS.Timeout | undefined;
  #nextId = 1;
  #closed = false;

  constructor({ timeoutMs = 5000 }: { timeoutMs?: number } = {}) {
    this.#timeoutMs = timeoutMs;
  }

  render(source: string, { dark = false }: { dark?: boolean } = {}): Promise<string> {
    if (this.#closed) return Promise.reject(new RenderError("engine", "The renderer is closed."));
    if (Buffer.byteLength(source) > MAX_SOURCE_BYTES) {
      return Promise.reject(new RenderError("too-large", "Diagrams can be up to 100 KB of text."));
    }
    if (this.#queue.length >= MAX_WAITING) {
      return Promise.reject(new RenderError("busy", "Too many diagrams are being drawn. Try again in a moment."));
    }
    return new Promise((resolve, reject) => {
      this.#queue.push({ id: this.#nextId++, source, dark, resolve, reject });
      this.#pump();
    });
  }

  async close() {
    this.#closed = true;
    const jobs = [...(this.#active ? [this.#active] : []), ...this.#queue];
    this.#queue = [];
    await this.#discardWorker();
    for (const job of jobs) job.reject(new RenderError("engine", "The renderer is closed."));
  }

  #pump() {
    if (this.#active || !this.#queue.length) return;
    if (!this.#worker) this.#start();
    if (!this.#ready) return;
    const job = this.#queue.shift()!;
    this.#active = job;
    const limit = this.#timeoutMs * (this.#isWarm ? 1 : 2);
    this.#timer = setTimeout(() => {
      const seconds = limit / 1000;
      void this.#discardWorker();
      job.reject(new RenderError("timeout", `This diagram took longer than ${seconds} seconds to draw.`));
      this.#pump();
    }, limit);
    this.#worker!.postMessage({ id: job.id, source: job.source, dark: job.dark });
  }

  #start() {
    const worker = new Worker(new URL("./server-worker.ts", import.meta.url), {
      resourceLimits: { maxOldGenerationSizeMb: 512 },
    });
    this.#worker = worker;
    worker.on("message", (message: { ready?: true; id?: number; svg?: string; error?: string }) => {
      if (worker !== this.#worker) return;
      if (message.ready) {
        this.#ready = true;
      } else if (this.#active?.id === message.id) {
        const job = this.#active!;
        clearTimeout(this.#timer);
        this.#active = null;
        this.#isWarm = true;
        if (message.svg !== undefined) job.resolve(message.svg);
        else job.reject(new RenderError("engine", message.error ?? "The engine gave no answer."));
      }
      this.#pump();
    });
    worker.on("error", (error: Error) => {
      if (worker !== this.#worker) return;
      const failed = this.#ready ? [this.#active] : this.#queue.splice(0);
      void this.#discardWorker();
      for (const job of failed) job?.reject(new RenderError("engine", error.message));
      this.#pump();
    });
  }

  async #discardWorker() {
    const worker = this.#worker;
    clearTimeout(this.#timer);
    this.#worker = null;
    this.#ready = false;
    this.#isWarm = false;
    this.#active = null;
    await worker?.terminate();
  }
}
