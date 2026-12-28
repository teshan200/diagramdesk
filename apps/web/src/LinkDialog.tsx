import { readLink, writeLinks } from "@diagramdesk/puml";
import { useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from "react";
import { LinkField } from "./LinkField.tsx";

/** Past this, some chats and servers cut an address short. */
const LONG = 4000;

function Dialog({ title, onClose, children }: { title: string; onClose(): void; children: ReactNode }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const id = useId();
  useEffect(() => dialog.current!.showModal(), []);
  return (
    <dialog ref={dialog} className="link-dialog" aria-labelledby={id} onClose={onClose}>
      <h2 id={id}>{title}</h2>
      {children}
    </dialog>
  );
}

interface OpenProps {
  onOpen(name: string, source: string): void;
  onClose(): void;
}

/** Closing it this way, and not just removing it, gives the focus back. */
const closeAround = (element: Element) => element.closest("dialog")!.close();

export function OpenLinkDialog({ onOpen, onClose }: OpenProps) {
  const [link, setLink] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  const id = useId();
  async function open(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const result = await readLink(link);
    if ("refused" in result) return setProblem(result.refused);
    closeAround(form);
    onOpen(result.name, result.source);
  }
  return (
    <Dialog title="Open a PlantUML link" onClose={onClose}>
      <form onSubmit={open}>
        <label htmlFor={id}>Link</label>
        <input
          id={id}
          autoFocus
          autoComplete="off"
          spellCheck={false}
          placeholder="https://www.plantuml.com/plantuml/uml/..."
          value={link}
          aria-invalid={Boolean(problem)}
          aria-describedby={`${id}-note`}
          onChange={(event) => {
            setLink(event.target.value);
            setProblem(null);
          }}
        />
        {problem ? (
          <p id={`${id}-note`} className="link-problem" role="alert">
            {problem}
          </p>
        ) : (
          <p id={`${id}-note`}>The diagram is inside the link, so it is read here and no other site is contacted. Kroki links work too.</p>
        )}
        <div className="link-actions">
          <button type="submit" className="solid" disabled={!link.trim()}>
            Open
          </button>
          <button type="button" className="outline" onClick={(event) => closeAround(event.currentTarget)}>
            Cancel
          </button>
        </div>
      </form>
    </Dialog>
  );
}

export function ExportLinkDialog({ source, onClose }: { source: string; onClose(): void }) {
  const [links, setLinks] = useState<Awaited<ReturnType<typeof writeLinks>> | null>(null);
  useEffect(() => {
    let current = true;
    void writeLinks(source).then((made) => current && setLinks(made));
    return () => {
      current = false;
    };
  }, [source]);
  return (
    <Dialog title="PlantUML link" onClose={onClose}>
      <p>
        These links hold the whole diagram as it is now, so anyone who has one can read the code. Opening one sends the diagram to
        plantuml.com, which draws it.
      </p>
      {links && (
        <>
          <LinkField label="Page link" hint="To view and edit" url={links.page} />
          <LinkField label="Picture link" hint="For a README or wiki" url={links.picture} />
          {links.page.length > LONG && (
            <p>This diagram makes a long link of {links.page.length.toLocaleString("en")} characters. Some sites and chats cut links this long.</p>
          )}
        </>
      )}
      <button type="button" className="outline" onClick={(event) => closeAround(event.currentTarget)}>
        Close
      </button>
    </Dialog>
  );
}
