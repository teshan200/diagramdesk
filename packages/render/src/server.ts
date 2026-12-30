import { Worker } from "node:worker_threads";

export const MAX_SOURCE_BYTES = 100 * 1024;
const MAX_WAITING = 100;
const MAX_WAITING_EACH = 3;
/** Large real diagrams stay under 150. */
const MAX_MEMORY_MB = 256;
/** On a busy computer a drawing may take this many times its limit by the clock. */
const BUSY = 3;
/** The longest rest is this many times the first. */
const LONGEST_REST = 32;
const MINUTE = 60_000;

export class RenderError extends Error {
  readonly reason: "too-large" | "timeout" | "memory" | "resting" | "busy" | "engine";
  constructor(reason: RenderError["reason"], message: string) {
    super(message);
    this.name = "RenderError";
    this.reason = reason;
  }
}

const tooSlow = () => new RenderError("timeout", "This diagram took too long to draw.");
const tooMuchMemory = () => new RenderError("memory", "This diagram needs too much memory to draw.");

/** Milliseconds of work a worker has done so far. Node can tell since 24.6; before that, the clock has to do. */
function processorTime(worker: Worker): Promise<number> | null {
  if (typeof worker.cpuUsage !== "function") return null;
  return worker.cpuUsage().then(
    ({ user, system }) => (user + system) / 1000,
    () => 0,
  );
}

interface Job {
  id: number;
  source: string;
  dark: boolean;
  who: string | undefined;
  resolve(svg: string): void;
  reject(error: Error): void;
}
interface Slot {
  worker: Worker;
  ready: boolean;
  job: Job | null;
  timer: NodeJS.Timeout | undefined;
  watch: NodeJS.Timeout | undefined;
}
interface Options {
  /** Time the processor may spend on one drawing. Waiting for a busy computer does not count. */
  timeoutMs?: number;
  /** How many diagrams can be drawn at the same time. */
  workers?: number;
  /** How long someone waits after a drawing that had to be stopped. Doubles each time. */
  restMs?: number;
}

/**
 * Renders PlantUML to SVG in worker threads. A diagram that takes too much time
 * or memory takes its worker down with it, and a new one takes its place.
 *
 * With `who` given, people take turns: one drawing at a time each, and a rest
 * after a drawing that had to be stopped. So nobody can keep the others waiting.
 */
export class ServerRenderer {
  readonly #timeoutMs: number;
  readonly #size: number;
  readonly #restMs: number;
  #slots: Slot[] = [];
  #queue: Job[] = [];
  /** When each person who is still waiting had their last turn. */
  #lastTurn = new Map<string | undefined, number>();
  #resting = new Map<string, { times: number; until: number }>();
  #nextId = 1;
  #closed = false;

  constructor({ timeoutMs = 5000, workers = 1, restMs = 10_000 }: Options = {}) {
    this.#timeoutMs = timeoutMs;
    this.#size = workers;
    this.#restMs = restMs;
  }

  render(source: string, { dark = false, who }: { dark?: boolean; who?: string } = {}): Promise<string> {
    if (this.#closed) return Promise.reject(new RenderError("engine", "The renderer is closed."));
    if (Buffer.byteLength(source) > MAX_SOURCE_BYTES) {
      return Promise.reject(new RenderError("too-large", "Diagrams can be up to 100 KB of text."));
    }
    const rest = this.#restOf(who);
    if (rest) return Promise.reject(rest);
    if (who !== undefined && this.#queue.filter((job) => job.who === who).length >= MAX_WAITING_EACH) {
      return Promise.reject(new RenderError("busy", "Your other diagrams are still being drawn. Try again in a moment."));
    }
    if (this.#queue.length >= MAX_WAITING) {
      return Promise.reject(new RenderError("busy", "Too many diagrams are being drawn. Try again in a moment."));
    }
    return new Promise((resolve, reject) => {
      this.#queue.push({ id: this.#nextId++, source, dark, who, resolve, reject });
      this.#pump();
    });
  }

  async close() {
    this.#closed = true;
    const slots = this.#slots;
    const jobs = [...slots.flatMap(({ job }) => job ?? []), ...this.#queue];
    this.#slots = [];
    this.#queue = [];
    for (const slot of slots) this.#unwatch(slot);
    await Promise.all(slots.map(({ worker }) => worker.terminate()));
    for (const job of jobs) job.reject(new RenderError("engine", "The renderer is closed."));
  }

  #restOf(who: string | undefined): RenderError | null {
    const left = who === undefined ? 0 : (this.#resting.get(who)?.until ?? 0) - Date.now();
    if (left <= 0) return null;
    return new RenderError(
      "resting",
      `Your last diagram was too heavy to draw. Wait ${Math.ceil(left / 1000)} seconds, then try a simpler one.`,
    );
  }

  /** Whoever has waited longest since their last turn goes first. */
  #next(): Job | undefined {
    const drawing = new Set(this.#slots.flatMap(({ job }) => (job?.who === undefined ? [] : job.who)));
    let next: Job | undefined;
    for (const job of this.#queue) {
      if (job.who !== undefined && drawing.has(job.who)) continue;
      if (!next || (this.#lastTurn.get(job.who) ?? 0) < (this.#lastTurn.get(next.who) ?? 0)) next = job;
    }
    return next;
  }

  #pump() {
    while (this.#queue.length) {
      while (this.#slots.length < this.#size) this.#start();
      const slot = this.#slots.find(({ ready, job }) => ready && !job);
      const job = slot && this.#next();
      if (!job) return;
      this.#queue.splice(this.#queue.indexOf(job), 1);
      this.#lastTurn.set(job.who, job.id);
      slot.job = job;
      const spent = processorTime(slot.worker);
      slot.timer = setTimeout(() => this.#stop(slot, tooSlow()), this.#timeoutMs * (spent ? BUSY : 1));
      slot.watch = setInterval(() => {
        void this.#checkMemory(slot, job);
        if (spent) void this.#checkTime(slot, job, spent);
      }, 100);
      slot.worker.postMessage({ id: job.id, source: job.source, dark: job.dark });
    }
    this.#lastTurn.clear();
  }

  #start() {
    const worker = new Worker(new URL("./server-worker.ts", import.meta.url), {
      resourceLimits: { maxOldGenerationSizeMb: MAX_MEMORY_MB },
    });
    const slot: Slot = { worker, ready: false, job: null, timer: undefined, watch: undefined };
    this.#slots.push(slot);
    worker.on("message", (message: { ready?: true; id?: number; svg?: string; error?: string }) => {
      if (!this.#slots.includes(slot)) return;
      if (message.ready) {
        slot.ready = true;
      } else if (slot.job?.id === message.id) {
        const job = slot.job!;
        this.#unwatch(slot);
        slot.job = null;
        if (message.svg !== undefined) job.resolve(message.svg);
        else job.reject(new RenderError("engine", message.error ?? "The engine gave no answer."));
      }
      this.#pump();
    });
    worker.on("error", (error: Error & { code?: string }) => {
      if (!this.#slots.includes(slot)) return;
      if (slot.job) {
        const isMemory = error.code === "ERR_WORKER_OUT_OF_MEMORY";
        this.#stop(slot, isMemory ? tooMuchMemory() : new RenderError("engine", error.message));
        return;
      }
      this.#slots.splice(this.#slots.indexOf(slot), 1);
      void worker.terminate();
      // An engine that cannot start will not start for the others either.
      if (!slot.ready) for (const job of this.#queue.splice(0)) job.reject(new RenderError("engine", error.message));
    });
  }

  #unwatch({ timer, watch }: Slot) {
    clearTimeout(timer);
    clearInterval(watch);
  }

  /** Node only limits the heap. The engine keeps long texts outside it, so those are counted here. */
  async #checkMemory(slot: Slot, job: Job) {
    const used = await slot.worker.getHeapStatistics().catch(() => null);
    if (!used || slot.job !== job || !this.#slots.includes(slot)) return;
    if (used.used_heap_size + used.external_memory > MAX_MEMORY_MB * 1024 * 1024) this.#stop(slot, tooMuchMemory());
  }

  async #checkTime(slot: Slot, job: Job, before: Promise<number>) {
    const used = (await processorTime(slot.worker)!) - (await before);
    if (used > this.#timeoutMs && slot.job === job && this.#slots.includes(slot)) this.#stop(slot, tooSlow());
  }

  /** Ends a drawing together with its worker, and gets a new worker ready. */
  #stop(slot: Slot, error: RenderError) {
    const job = slot.job!;
    this.#unwatch(slot);
    this.#slots.splice(this.#slots.indexOf(slot), 1);
    void slot.worker.terminate();
    if (job.who !== undefined) this.#rest(job.who);
    job.reject(error);
    this.#start();
    this.#pump();
  }

  #rest(who: string) {
    const now = Date.now();
    // Ten quiet minutes wipe the slate clean.
    for (const [name, { until }] of this.#resting) if (until + 10 * MINUTE < now) this.#resting.delete(name);
    const times = (this.#resting.get(who)?.times ?? 0) + 1;
    this.#resting.set(who, { times, until: now + this.#restMs * Math.min(2 ** (times - 1), LONGEST_REST) });
    const refusal = this.#restOf(who)!;
    this.#queue = this.#queue.filter((job) => job.who !== who || void job.reject(refusal));
  }
}
