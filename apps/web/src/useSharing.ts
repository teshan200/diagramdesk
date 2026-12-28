import type { Clash } from "@diagramdesk/puml";
import { useCallback, useEffect, useRef, useState } from "react";
import { API, editLink, viewLink, type OpenedSheet } from "./api.ts";
import { SharedSheet, type LinkStatus } from "./shared-sheet.ts";
import { forgetShared, rememberShared, type SavedSheet } from "./storage.ts";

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
  const id = shared?.sheet.id;
  const key = shared?.key ?? null;
  useEffect(() => {
    if (!shared || !id) return;
    history.replaceState(null, "", key ? editLink(id, key) : viewLink(id));
    const sheet = new SharedSheet({
      api: API,
      key,
      sheet: shared.sheet,
      read: () => latest.current.read(),
      write: (next) => latest.current.write(next),
      onStatus: (next) => {
        setStatus(next);
        if (next.kind === "ended") {
          setClashes(null);
          forgetShared(id);
        }
      },
      onClash: (list) => setClashes((old) => ({ id: (old?.id ?? 0) + 1, list })),
      onPeople: setPeople,
    });
    link.current = sheet;
    return () => {
      sheet.close();
      link.current = null;
    };
    // A new key means a new link. The sheet it starts from comes along with it.
  }, [shared, id, key]);

  useEffect(() => {
    link.current?.changed();
  }, [name, source]);

  useEffect(() => {
    if (!id) return;
    if (key) rememberShared({ id, key, name });
    else if (opened?.keyRefused) forgetShared(id);
  }, [id, key, name, opened]);

  useEffect(() => {
    if (!id || !key) return;
    const onLeave = (event: BeforeUnloadEvent) => {
      if (leaving.current || !link.current) return;
      // After sharing ends, this page holds the only copy.
      if (ended || !link.current.isSaved) event.preventDefault();
    };
    addEventListener("beforeunload", onLeave);
    return () => removeEventListener("beforeunload", onLeave);
  }, [id, key, ended]);

  const leave = useCallback(() => {
    leaving.current = true;
  }, []);

  return {
    shared,
    status,
    people,
    clashes,
    /** Someone with only a view link, or anyone once sharing has ended. */
    viewOnly: Boolean(shared) && (!key || ended),
    start: setShared,
    replaceKey(next: string) {
      setShared((old) => old && { ...old, sheet: link.current?.base ?? old.sheet, key: next });
    },
    /** Call when the text is safe elsewhere, so leaving raises no warning. */
    leave,
    hold: (held: boolean) => link.current?.hold(held),
    settle(choices: ("mine" | "theirs")[]) {
      const settled = clashes?.id;
      link.current?.settle(choices);
      // Settling can bring up a new clash at once. Leave that one open.
      setClashes((now) => (now?.id === settled ? null : now));
    },
  };
}
