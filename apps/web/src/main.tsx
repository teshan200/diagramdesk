import "@fontsource-variable/atkinson-hyperlegible-next";
import "@fontsource/commit-mono/400.css";
import "./styles.css";
import { StrictMode, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { canShare, openSheet, type OpenedSheet } from "./api.ts";
import { App } from "./App.tsx";

const linked = canShare ? /\/s\/([\w-]+)\/?$/.exec(location.pathname)?.[1] : undefined;

function SharedPage({ id }: { id: string }) {
  const [opened, setOpened] = useState<OpenedSheet | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  useEffect(() => {
    let current = true;
    openSheet(id, location.hash.slice(1) || null).then(
      (result) => current && setOpened(result),
      (error: Error) => current && setProblem(error.message),
    );
    return () => {
      current = false;
    };
  }, [id]);
  if (opened) return <App opened={opened} />;
  return (
    <main className="no-sheet">
      <h1>{problem ? "No sheet here" : "Opening the sheet"}</h1>
      {problem && (
        <>
          <p>{problem}</p>
          <p>
            <button type="button" className="outline" onClick={() => location.reload()}>
              Try again
            </button>{" "}
            <a className="outline" href={`${import.meta.env.BASE_URL}edit/`}>
              Open your own sheet
            </a>
          </p>
        </>
      )}
    </main>
  );
}

// Pasting the edit link over the view link changes only the part after "#".
if (linked) addEventListener("hashchange", () => location.reload());

createRoot(document.getElementById("root")!).render(
  <StrictMode>{linked ? <SharedPage id={linked} /> : <App opened={null} />}</StrictMode>,
);
