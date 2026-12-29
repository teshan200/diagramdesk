/** Counts actions per address in windows of one minute, or another length. Kept in memory only. */
export class RateLimit {
  readonly #most: number;
  readonly #length: number;
  readonly #now: () => number;
  #window = 0;
  #counts = new Map<string, number>();

  constructor(most: number, now: () => number = Date.now, length = 60_000) {
    this.#most = most;
    this.#length = length;
    this.#now = now;
  }

  /** True while the address is within its limit. */
  allow(address: string): boolean {
    const window = Math.floor(this.#now() / this.#length);
    if (window !== this.#window) {
      this.#window = window;
      this.#counts.clear();
    }
    const count = (this.#counts.get(address) ?? 0) + 1;
    this.#counts.set(address, count);
    return count <= this.#most;
  }

  /** Takes back one counted action. */
  giveBack(address: string) {
    const count = this.#counts.get(address);
    if (count) this.#counts.set(address, count - 1);
  }

  isSpent(address: string): boolean {
    return Math.floor(this.#now() / this.#length) === this.#window && (this.#counts.get(address) ?? 0) >= this.#most;
  }
}

/** One home or office usually holds a whole IPv6 /64, so count that as one address. */
export function addressGroup(ip: string): string {
  const v4 = /^(?:::ffff:)?(\d+\.\d+\.\d+\.\d+)$/i.exec(ip);
  if (v4) return v4[1]!;
  const [head = "", tail] = ip.split("::");
  const groups = head.split(":").filter(Boolean);
  if (tail !== undefined) {
    const rest = tail.split(":").filter(Boolean);
    while (groups.length + rest.length < 8) groups.push("0");
    groups.push(...rest);
  }
  return groups.slice(0, 4).join(":");
}
