import type { SheetState } from "./shared-sheet.ts";
import type { SavedSheet } from "./storage.ts";

export const API = `${location.origin}${import.meta.env.BASE_URL}api/`;
/** The site can also be served as plain files, and then there is nothing to share through. */
export const canShare = import.meta.env.VITE_SHARING !== "off";

export interface OpenedSheet {
  sheet: SheetState;
  key: string | null;
  /** The address had an edit key, but it no longer fits. */
  keyRefused: boolean;
}

export const viewLink = (id: string) => `${location.origin}${import.meta.env.BASE_URL}s/${id}`;
export const editLink = (id: string, key: string) => `${viewLink(id)}#${key}`;

async function send(path: string, method: string, key: string | null, body?: unknown) {
  const response = await fetch(API + path, {
    method,
    headers: {
      ...(key && { Authorization: `Bearer ${key}` }),
      ...(body !== undefined && { "Content-Type": "application/json" }),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  }).catch(() => {
    throw new Error("The server did not answer. Check your connection and try again.");
  });
  const answer = await response.json().catch(() => null);
  if (!response.ok || !answer) throw new Error(answer?.error ?? "The server did not answer. Try again in a moment.");
  return answer;
}

export const shareSheet = (sheet: SavedSheet): Promise<{ sheet: SheetState; key: string }> =>
  send("sheets", "POST", null, { name: sheet.name, source: sheet.source });

export async function openSheet(id: string, key: string | null): Promise<OpenedSheet> {
  const { sheet, canEdit } = await send(`sheets/${id}`, "GET", key);
  return { sheet, key: canEdit ? key : null, keyRefused: Boolean(key) && !canEdit };
}

export const replaceEditLink = async (id: string, key: string): Promise<string> =>
  (await send(`sheets/${id}/key`, "POST", key)).key;

export const stopSharing = (id: string, key: string): Promise<unknown> => send(`sheets/${id}`, "DELETE", key);
