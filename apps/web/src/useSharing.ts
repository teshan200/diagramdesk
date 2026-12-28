import type { Clash } from "@diagramdesk/puml";
import { useCallback, useEffect, useRef, useState } from "react";
import { API, viewLink, type Access, type OpenedSheet } from "./api.ts";
import { SharedSheet, type LinkStatus, type SheetState } from "./shared-sheet.ts";
import type { SavedSheet } from "./storage.ts";

interface Page {
  read(): SavedSheet;
  write(next: SavedSheet): void;
}

/** Joins the open sheet to its shared copy, while there is one. */
export function useSharing(opened: OpenedSheet | null, { name, source }: SavedSheet, page: Page) {
  const [shared, setShared] = useState(opened);
  const [status, setStatus] = useState<LinkStatus>({ kind: "saving" });
  const [clashes, setClashes] = useState<{ id: number; list: Clash[] } | null>(null);
  const [people, setPeople] = useState(1);
  const link = useRef<SharedSheet | null>(null);
  const leaving = useRef(false);
  const latest = useRef(page);
  useEffect(() => {
    latest.current = page;
  });

  const ended = status.kind === "ended";
  const sheet = shared?.sheet;
  const id = sheet?.id;
  const canEdit = Boolean(shared?.access.role);
  useEffect(() => {
    if (!sheet) return;
    // Access belongs to the account, so the address never needs to hold the key.
    if (canEdit) history.replaceState(null, "", viewLink(sheet.id));
    const live = new SharedSheet({
      api: API,
      canEdit,
      sheet,
      read: () => latest.current.read(),
      write: (next) => latest.current.write(next),
      onStatus: (next) => {
        setStatus(next);
        if (next.kind === "ended") setClashes(null);
      },
      onClash: (list) => setClashes((old) => ({ id: (old?.id ?? 0) + 1, list })),
      onPeople: setPeople,
    });
    link.current = live;
    return () => {
      live.close();
      link.current = null;
    };
  }, [sheet, canEdit]);

  useEffect(() => {
    link.current?.changed();
  }, [name, source]);

  useEffect(() => {
    if (!id || !canEdit) return;
    const onLeave = (event: BeforeUnloadEvent) => {
      if (leaving.current || !link.current) return;
      // After sharing ends, this page holds the only copy.
      if (ended || !link.current.isSaved) event.preventDefault();
    };
    addEventListener("beforeunload", onLeave);
    return () => removeEventListener("beforeunload", onLeave);
  }, [id, canEdit, ended]);

  const leave = useCallback(() => {
    leaving.current = true;
  }, []);

  return {
    shared,
    status,
    people,
    clashes,
    /** Someone with only a view link, or anyone once sharing has ended. */
    viewOnly: Boolean(shared) && (!canEdit || ended),
    start: setShared,
    setAccess(access: Access) {
      setShared((old) => old && { ...old, access });
    },
    /** Call when the text is safe elsewhere, so leaving raises no warning. */
    leave,
    catchUp: (sheet: SheetState) => link.current?.catchUp(sheet),
    hold: (held: boolean) => link.current?.hold(held),
    settle(choices: ("mine" | "theirs")[]) {
      const settled = clashes?.id;
      link.current?.settle(choices);
      // Settling can bring up a new clash at once. Leave that one open.
      setClashes((now) => (now?.id === settled ? null : now));
    },
  };
}
