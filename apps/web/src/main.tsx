import "@fontsource-variable/atkinson-hyperlegible-next";
import "@fontsource/commit-mono/400.css";
import "./styles.css";
import { StrictMode, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { ApiError, hasServer, openSheet, signInAndReturn, type OpenedSheet } from "./api.ts";
import { App } from "./App.tsx";

const linked = hasServer ? /\/s\/([\w-]+)\/?$/.exec(location.pathname)?.[1] : undefined;

function SharedPage({ id }: { id: string }) {
  const [opened, setOpened] = useState<OpenedSheet | null>(null);
  const [problem, setProblem] = useState<ApiError | null>(null);
  useEffect(() => {
    let current = true;
    openSheet(id, location.hash.slice(1) || null).then(
      (result) => current && setOpened(result),
      (error: ApiError) => current && setProblem(error),
    );
    return () => {
      current = false;
    };
  }, [id]);
  if (opened) return <App opened={opened} />;
  return (
    <main className="no-sheet">
      <h1>{!problem ? "Opening the sheet" : problem.status === 401 ? "Sign in to open this sheet" : "This sheet cannot be opened"}</h1>
      {problem && (
        <>
          <p>{problem.message}</p>
          <p>
            {problem.status === 401 ? (
              <button type="button" className="solid" onClick={signInAndReturn}>
                Sign in
              </button>
            ) : (
              <button type="button" className="outline" onClick={() => location.reload()}>
                Try again
              </button>
            )}{" "}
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
