import { createHash } from "node:crypto";

const LONGEST_WAIT = 2000;

/**
 * Asks Have I Been Pwned whether a password is known from a leak. Only the first 5
 * of the 40 characters of its SHA-1 hash are sent. The answer holds every leaked
 * hash that starts the same way, so the service cannot tell which one was meant.
 */
export function leakCheck(ask: typeof fetch = fetch) {
  return async (password: string): Promise<boolean> => {
    const hash = createHash("sha1").update(password).digest("hex").toUpperCase();
    const [start, rest] = [hash.slice(0, 5), hash.slice(5)];
    try {
      const answer = await ask(`https://api.pwnedpasswords.com/range/${start}`, {
        // Made-up lines hide how long the answer is. They have a count of 0.
        headers: { "Add-Padding": "true", "User-Agent": "password-check" },
        redirect: "error",
        signal: AbortSignal.timeout(LONGEST_WAIT),
      });
      if (!answer.ok) throw new Error(`it answered ${answer.status}`);
      return (await answer.text()).split(/\r?\n/).some((line) => {
        const [found, count] = line.split(":");
        return found?.toUpperCase() === rest && Number(count) > 0;
      });
    } catch (error) {
      // People must still be able to choose a password while the service is down.
      console.error("Could not look for a password in known leaks:", (error as Error).message);
      return false;
    }
  };
}
