import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { RateLimit } from "./limits.ts";

const WRONG_PASSWORDS = 10;
const WINDOW = 15 * 60 * 1000;

/**
 * Counts wrong passwords per account, whichever address they come from. Only
 * browsers that have not been in the account before share that count. A browser
 * that has been carries a mark and is counted by itself, so strangers cannot
 * lock the owner out.
 */
export class Guesses {
  readonly #secret: string;
  readonly #wrong: RateLimit;

  constructor(secret: string, now?: () => number) {
    this.#secret = secret;
    this.#wrong = new RateLimit(WRONG_PASSWORDS, now, WINDOW);
  }

  #sign(id: string, email: string) {
    return createHmac("sha256", this.#secret).update(`known browser\n${id}\n${email.toLowerCase()}`).digest("base64url");
  }

  /** A mark for a browser whose owner has just shown that the account is theirs. */
  mark(email: string): string {
    const id = randomBytes(16).toString("base64url");
    return `${id}.${this.#sign(id, email)}`;
  }

  /** Whether this browser has been in this account before. */
  knows(email: string, mark: string | null | undefined): boolean {
    const [id = "", signature = ""] = (mark ?? "").split(".");
    const [given, right] = [Buffer.from(signature), Buffer.from(this.#sign(id, email))];
    return given.length === right.length && timingSafeEqual(given, right);
  }

  #countedAs(email: string, mark: string | null | undefined): string {
    return this.knows(email, mark) ? `browser ${mark!.split(".")[0]}` : `account ${email.toLowerCase()}`;
  }

  /** Counts a try before its password is checked, so many at once cannot slip through. */
  start(email: string, mark?: string | null): boolean {
    return this.#wrong.allow(this.#countedAs(email, mark));
  }

  /** The password was right, or was never checked. */
  takeBack(email: string, mark?: string | null) {
    this.#wrong.giveBack(this.#countedAs(email, mark));
  }
}

/**
 * Lets a few run at once and a few more wait. Returns null for the rest. Work that
 * goes first has a queue of its own, so a crowd cannot keep it out.
 */
export function gate(atOnce: number, mostWaiting: number) {
  let running = 0;
  const [ahead, others]: (() => void)[][] = [[], []];
  return async <T>(work: () => Promise<T>, first = false): Promise<T | null> => {
    if (running >= atOnce) {
      const waiting = first ? ahead! : others!;
      if (waiting.length >= mostWaiting) return null;
      // Whoever finishes hands over the place, so `running` stays as it is.
      await new Promise<void>((resolve) => waiting.push(resolve));
    } else running++;
    try {
      return await work();
    } finally {
      const next = ahead!.shift() ?? others!.shift();
      if (next) next();
      else running--;
    }
  };
}
