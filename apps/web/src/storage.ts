import { starters } from "@diagramdesk/puml";

export interface SavedSheet {
  name: string;
  source: string;
}

const SHEET = "diagramdesk:sheet";
const HANDOFF = "diagramdesk:handoff";

function read(storage: () => Storage, key: string): SavedSheet | null {
  try {
    const saved = JSON.parse(storage().getItem(key) ?? "null");
    if (typeof saved?.name === "string" && typeof saved.source === "string") return saved;
  } catch {
    // Storage can be blocked or hold something unreadable.
  }
  return null;
}

function write(storage: () => Storage, key: string, sheet: SavedSheet) {
  try {
    storage().setItem(key, JSON.stringify(sheet));
  } catch {
    // Nothing useful to do when storage is full or blocked.
  }
}

export const readSheet = () => read(() => localStorage, SHEET);
export const saveSheet = (sheet: SavedSheet) => write(() => localStorage, SHEET, sheet);

/** Carries a sheet from the landing page to the editor, within this tab. */
export const readHandoff = () => read(() => sessionStorage, HANDOFF);
export const saveHandoff = (sheet: SavedSheet) => write(() => sessionStorage, HANDOFF, sheet);
export function clearHandoff() {
  try {
    sessionStorage.removeItem(HANDOFF);
  } catch {
    // Blocked storage held nothing to clear.
  }
}

/** Asks first when opening another sheet in the editor would lose someone's own work. */
export function mayReplaceSaved(next: SavedSheet): boolean {
  const saved = readSheet();
  if (!saved || saved.source === next.source || starters.some((starter) => starter.source === saved.source)) return true;
  return confirm(`The editor already holds "${saved.name || "Untitled"}". Replace it with this sheet?`);
}
