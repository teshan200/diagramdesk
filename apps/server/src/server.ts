import { serve } from "@hono/node-server";
import { mkdirSync } from "node:fs";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { dirname } from "node:path";
import { createApp, type Limits } from "./app.ts";
import { SheetStore } from "./store.ts";

export interface ServerOptions {
  /** Where sheets are kept, or ":memory:". */
  database: string;
  port: number;
  /** Only this computer can connect, unless you set another host. */
  host?: string;
  site?: string;
  limits?: Partial<Limits>;
  trustProxy?: boolean;
}

export async function startServer({ database, port, host = "127.0.0.1", ...options }: ServerOptions) {
  if (database !== ":memory:") mkdirSync(dirname(database), { recursive: true });
  const store = new SheetStore(database);
  store.removeExpired();
  const cleaning = setInterval(() => store.removeExpired(), 24 * 60 * 60 * 1000);
  cleaning.unref();
  const app = createApp({ store, ...options });
  const server = await new Promise<Server>((resolve, reject) => {
    const starting = serve({ fetch: app.fetch, port, hostname: host }, () => resolve(starting)) as Server;
    starting.once("error", reject);
  });
  return {
    port: (server.address() as AddressInfo).port,
    async close() {
      clearInterval(cleaning);
      const closed = new Promise((resolve) => server.close(resolve));
      server.closeAllConnections();
      await closed;
      store.close();
    },
  };
}
