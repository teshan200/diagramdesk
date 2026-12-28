import "@fontsource-variable/atkinson-hyperlegible-next";
import "./styles.css";
import "./account.css";
import { StrictMode, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { BASE, hasServer, takeReturn, whoAmI, type Account } from "./api.ts";
import { Diagrams } from "./Diagrams.tsx";
import { SignIn } from "./SignIn.tsx";

function AccountPage() {
  const [account, setAccount] = useState<Account | null | undefined>(undefined);
  const [query] = useState(() => new URLSearchParams(location.search));
  const resetting = query.has("token");

  useEffect(() => {
    // Reset tokens and error codes should not stay in the address bar.
    history.replaceState(null, "", location.pathname);
    void whoAmI().then((found) => {
      const next = found && !resetting ? takeReturn() : null;
      if (next) location.replace(next);
      else setAccount(found);
    });
  }, [resetting]);

  return (
    <>
      <header className="bar">
        <h1>
          <a href={BASE}>Diagram Desk</a>
        </h1>
        <a className="bar-button bar-end" href={`${BASE}edit/`}>
          Editor
        </a>
      </header>
      <main className="account">
        {!hasServer ? (
          <p>This copy of Diagram Desk has no accounts. The editor works without one.</p>
        ) : account === undefined ? null : account && !resetting ? (
          <Diagrams account={account} />
        ) : (
          <SignIn token={query.get("token")} error={query.get("error")} />
        )}
      </main>
    </>
  );
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <AccountPage />
  </StrictMode>,
);
