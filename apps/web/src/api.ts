import type { DiagramType } from "@diagramdesk/puml";
import type { SheetState } from "./shared-sheet.ts";
import type { SavedSheet } from "./storage.ts";

export const BASE = import.meta.env.BASE_URL;
export const API = `${location.origin}${BASE}api/`;
/** What people give Claude or ChatGPT to connect it. */
export const MCP_ADDRESS = `${location.origin}${BASE}mcp`;
/** The site can also be served as plain files. Accounts and sharing are left out then. */
export const hasServer = import.meta.env.VITE_SHARING !== "off";

export interface Access {
  role: "owner" | "editor" | null;
  public: boolean;
  editKey: string | null;
  /** Whoever runs the site has stopped it from being shared. Only its owner is told. */
  takenDown?: boolean;
}
export interface OpenedSheet {
  sheet: SheetState;
  access: Access;
  /** Why someone who came with an edit link can only view. */
  note?: string;
  /** Signing in would let them do more. */
  canSignIn?: boolean;
}
export interface ListedSheet {
  id: string;
  name: string;
  type: DiagramType;
  changedAt: number;
  role: "owner" | "editor";
  public: boolean;
  hasEditLink: boolean;
}
export interface Account {
  id: string;
  email: string;
}

export class ApiError extends Error {
  readonly status: number;
  readonly code: string | undefined;
  constructor(status: number, message: string, code?: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export const viewLink = (id: string) => `${location.origin}${BASE}s/${id}`;
export const editLink = (id: string, key: string) => `${viewLink(id)}#${key}`;

/** Where to report a shared diagram. */
export const reportLink = (id: string) => `${BASE}about/?report=${id}`;

/** Asks the server for something, and throws an ApiError unless that went well. */
async function ask(method: string, path: string, body?: unknown): Promise<Response> {
  let response: Response;
  try {
    response = await fetch(API + path, {
      method,
      headers: body === undefined ? undefined : { "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new ApiError(0, "The server did not answer. Check your connection and try again.");
  }
  if (response.ok) return response;
  const answer = parse(await response.text());
  // Our own server says how long to wait. The sign-in library does not.
  const reason =
    response.status === 429
      ? (answer?.error ?? "Too many tries. Wait a few minutes.")
      : (answer?.error ?? answer?.message ?? "The server had a problem. Try again in a moment.");
  throw new ApiError(response.status, reason, answer?.code);
}

function parse(text: string): any {
  try {
    return JSON.parse(text);
  } catch {
    // Not our server's answer. The status still says enough.
    return null;
  }
}

export const send = async <T>(method: string, path: string, body?: unknown): Promise<T> => parse(await (await ask(method, path, body)).text());

export interface ConnectedApp {
  id: string;
  name: string;
  since: number;
}
export const listApps = () => send<{ apps: ConnectedApp[] }>("GET", "apps").then(({ apps }) => apps);

/** The site an app says it is. Its name is its own choice, but this part it cannot fake. */
export const siteOf = (address: string) => {
  try {
    return new URL(address).host;
  } catch {
    return address;
  }
};

let account: Promise<Account | null> | undefined;
/** Who is signed in. Asked once per page. */
export const whoAmI = () =>
  (account ??= hasServer
    ? send<{ user: Account } | null>("GET", "auth/get-session").then(
        (session) => session?.user ?? null,
        () => null,
      )
    : Promise.resolve(null));

/** How someone signs in, and where else they are signed in. */
export interface AccountFacts {
  password: boolean;
  github: boolean;
  /** Other browsers that are signed in. */
  elsewhere: number;
  /** The server can send mail, which a new address or a first password needs. */
  mail: boolean;
}
export const readAccount = () => send<AccountFacts>("GET", "account");
/** Every diagram someone owns, as one zip file. */
export const readEverything = async () => (await ask("GET", "download")).blob();

export const saveToAccount = (sheet: SavedSheet) =>
  send<OpenedSheet>("POST", "sheets", { name: sheet.name, source: sheet.source });

export const setLinks = (id: string, change: { public?: boolean; edit?: boolean }) =>
  send<{ access: Access }>("POST", `sheets/${id}/links`, change).then(({ access }) => access);

export interface Listed {
  /** May open the admin page. */
  admin?: boolean;
  sheets: ListedSheet[];
  /** In bytes, with the history of every diagram. */
  storage: { used: number; limit: number };
}
export const listSheets = () => send<Listed>("GET", "sheets");

export interface Version {
  number: number;
  name: string;
  savedAt: number;
  by: "you" | "owner" | "editor" | null;
  app: string | null;
  restored: number | null;
}
export const listVersions = (id: string) =>
  send<{ versions: Version[] }>("GET", `sheets/${id}/versions`).then(({ versions }) => versions);
export const readVersion = (id: string, number: number) => send<SavedSheet>("GET", `sheets/${id}/versions/${number}`);
export const restoreVersion = (id: string, number: number) =>
  send<{ sheet: SheetState }>("POST", `sheets/${id}/versions/${number}/restore`).then(({ sheet }) => sheet);

/** Opens a sheet, and joins it first when the address holds an edit key. */
export async function openSheet(id: string, key: string | null): Promise<OpenedSheet> {
  let note: string | undefined;
  if (key) {
    try {
      return await send<OpenedSheet>("POST", `sheets/${id}/join`, { key });
    } catch (error) {
      if (!(error instanceof ApiError) || ![401, 403].includes(error.status)) throw error;
      note = error.status === 401 ? "View only. Sign in to edit" : error.message;
      const opened = await send<OpenedSheet>("GET", `sheets/${id}`).catch((refusal) => {
        // The edit link is what they came with, so that is what to explain.
        if (refusal instanceof ApiError && refusal.status === 401) {
          throw new ApiError(401, "You need an account to edit this sheet.");
        }
        throw refusal instanceof ApiError && refusal.status === 403 ? error : refusal;
      });
      return { ...opened, note, canSignIn: error.status === 401 };
    }
  }
  return send<OpenedSheet>("GET", `sheets/${id}`);
}

const NEXT = "diagramdesk:next";
const NEXT_LASTS = 60 * 60 * 1000;

/** Remembers a place on this site to go to after signing in. */
export function returnTo(to: string) {
  try {
    // A confirmation link opens in a new tab, so this cannot live in sessionStorage.
    localStorage.setItem(NEXT, JSON.stringify({ to, at: Date.now() }));
  } catch {
    // They land on their diagrams instead.
  }
}

/** Goes to the sign-in page, and comes back here afterwards. */
export function signInAndReturn() {
  returnTo(location.pathname + location.hash);
  location.assign(`${BASE}account/`);
}

/** Where to go after signing in, once. Only ever a place on this site. */
export function takeReturn(): string | null {
  try {
    const { to, at } = JSON.parse(localStorage.getItem(NEXT) ?? "{}");
    localStorage.removeItem(NEXT);
    if (typeof to !== "string" || Date.now() - at > NEXT_LASTS) return null;
    const target = new URL(to, location.origin);
    return target.origin === location.origin && to.startsWith("/") ? target.pathname + target.search + target.hash : null;
  } catch {
    return null;
  }
}
