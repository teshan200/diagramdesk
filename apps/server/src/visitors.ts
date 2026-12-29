import { isIP } from "node:net";
import { addressGroup } from "./limits.ts";

const isNearby = (ip: string) =>
  /^(?:::ffff:)?(?:127\.|10\.|192\.168\.|172\.(?:1[6-9]|2\d|3[01])\.)/i.test(ip) || ip === "::1" || /^f[cd]/i.test(ip);

/** An address as proxies write it, which can come with a port. */
function readAddress(text: string): string | null {
  const bare = /^\[(.+)\](?::\d+)?$/.exec(text)?.[1] ?? /^([\d.]+):\d+$/.exec(text)?.[1] ?? text;
  return isIP(bare) ? bare : null;
}

/**
 * Finds out who a request comes from, for the limits. Each proxy adds the address
 * it was called from to the end of X-Forwarded-For. Whatever stands before those
 * can be made up by the visitor, so only as many are believed as there are proxies.
 */
export function visitors(proxies: number, warn: (message: string) => void = console.warn) {
  const said = new Set<string>();
  const once = (message: string) => {
    if (said.has(message)) return;
    said.add(message);
    warn(message);
  };
  return (caller: string | undefined, forwarded: string | undefined): string => {
    const chain = (forwarded ?? "").split(",").map((part) => part.trim()).filter(Boolean);
    if (!proxies) {
      if (chain.length && caller && isNearby(caller)) {
        once("Requests seem to come through a proxy, but TRUST_PROXY is not set. All visitors then share one limit, and a few can lock everyone out. Set TRUST_PROXY to the number of proxies in front of this server.");
      }
      return addressGroup(caller || "unknown");
    }
    if (chain.length < proxies) {
      once(`TRUST_PROXY is ${proxies}, but a request came with ${chain.length} forwarded addresses. Set it to the number of proxies in front of this server, and let nobody reach the server without them.`);
    } else if (chain.length > proxies) {
      once(`TRUST_PROXY is ${proxies}, but a request came with ${chain.length} forwarded addresses. If there are more proxies in front of this server, set TRUST_PROXY to their number. If not, a visitor made one up, and it was ignored.`);
    }
    return addressGroup(readAddress(chain.at(-proxies) ?? chain[0] ?? "") ?? (caller || "unknown"));
  };
}
