import { codeAt, stepAt } from "../src/codes.ts";
import type { Mail } from "../src/mail.ts";
import { startServer, type ServerOptions } from "../src/server.ts";

const OPEN = { auth: false, save: 1e6, read: 1e6, create: 1e6, wrongKey: 1e6 };

/** A server with an outbox, and people who can sign up and call it. */
export async function startWorld(options: Partial<ServerOptions> = {}) {
  const outbox: Mail[] = [];
  const server = await startServer({ database: ":memory:", port: 0, outbox, ...options, limits: { ...OPEN, ...options.limits } });
  const root = `http://localhost:${server.port}`;

  function person() {
    const jar = new Map<string, string>();
    const cookie = () => [...jar].map(([name, value]) => `${name}=${value}`).join("; ");
    const send = async (path: string, init: RequestInit = {}) => {
      const response = await fetch(path.startsWith("http") ? path : root + path, {
        redirect: "manual",
        ...init,
        headers: { ...(jar.size && { Cookie: cookie() }), ...(init.headers as Record<string, string>) },
      });
      for (const line of response.headers.getSetCookie()) {
        const [, name, value] = /^([^=]+)=([^;]*)/.exec(line)!;
        if (value && !/max-age=0/i.test(line)) jar.set(name!, value);
        else jar.delete(name!);
      }
      return response;
    };
    const call = async (method: string, path: string, body?: unknown, headers: Record<string, string> = {}) => {
      const response = await send(`/api${path}`, {
        method,
        headers: { ...(body !== undefined && { "Content-Type": "application/json" }), Origin: root, ...headers },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      const text = await response.text();
      return { status: response.status, headers: response.headers, json: (text ? JSON.parse(text) : null) as any };
    };
    return { send, call, cookie };
  }

  const linkIn = (mail: Mail | undefined) => /https?:\/\/\S+\/api\/auth\/\S+/.exec(mail?.text ?? "")![0];
  const PASSWORD = "a long enough password";
  const signUp = (who: ReturnType<typeof person>, email: string, password = PASSWORD) =>
    who.call("POST", "/auth/sign-up/email", { name: "Someone", email, password, callbackURL: "/account/" });

  async function member(email: string) {
    const who = person();
    const answer = await signUp(who, email);
    if (answer.status !== 200) throw new Error(JSON.stringify(answer.json));
    await who.send(linkIn(outbox.findLast((mail) => mail.to === email)));
    return who;
  }
  /** Sets up an authenticator app and opens the admin page. */
  async function enterAdmin(who: ReturnType<typeof person>) {
    const { key } = (await who.call("POST", "/admin/setup")).json;
    const entered = await who.call("POST", "/admin/enter", { code: codeAt(key, stepAt(Date.now())) });
    if (entered.status !== 200) throw new Error(JSON.stringify(entered.json));
    return { key: key as string, recovery: entered.json.recovery as string[] };
  }
  return { enterAdmin, server, root, outbox, person, member, signUp, linkIn, PASSWORD };
}
export type World = Awaited<ReturnType<typeof startWorld>>;
export type Person = ReturnType<World["person"]>;
