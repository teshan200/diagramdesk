import "@fontsource-variable/atkinson-hyperlegible-next";
import "./styles.css";
import "./account.css";
import { StrictMode, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { BASE, hasServer, returnTo, takeReturn, whoAmI, type Account } from "./api.ts";
import { Diagrams } from "./Diagrams.tsx";
import { SignIn } from "./SignIn.tsx";

/** When an app sent someone here to sign in, this is where its request carries on. */
function appRequest(query: URLSearchParams): string | null {
  if (!query.has("client_id") || !query.has("sig")) return null;
  const request = new URLSearchParams(query);
  // The signature only covers this visit. Asking to sign in again would send them round in a circle.
  for (const name of ["sig", "exp", "ba_iat", "ba_param", "ba_pl", "max_age"]) request.delete(name);
  const prompts = (request.get("prompt") ?? "").split(" ").filter((prompt) => prompt && prompt !== "login");
  if (prompts.length) request.set("prompt", prompts.join(" "));
  else request.delete("prompt");
  return `${BASE}api/auth/oauth2/authorize?${request}`;
}

function AccountPage() {
  const [account, setAccount] = useState<Account | null | undefined>(undefined);
  const [query] = useState(() => new URLSearchParams(location.search));
  const resetting = query.has("token");
  const request = appRequest(query);

  useEffect(() => {
    // Reset tokens and error codes should not stay in the address bar.
    history.replaceState(null, "", location.pathname);
    if (request) returnTo(request);
    void whoAmI().then((found) => {
      const next = found && !resetting ? takeReturn() : null;
      if (next) location.replace(next);
      else setAccount(found);
    });
  }, [resetting, request]);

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
          <SignIn forApp={Boolean(request)} token={query.get("token")} error={query.get("error")} />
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
