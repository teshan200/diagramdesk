import "@fontsource-variable/atkinson-hyperlegible-next";
import "./styles.css";
import "./account.css";
import { StrictMode, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { BASE, send, siteOf, whoAmI, type Account } from "./api.ts";

/** Where the app gets its answer. A program on this computer listens on a local address. */
function answerGoesTo(address: string): string {
  try {
    const { protocol, hostname, host } = new URL(address);
    if (["localhost", "127.0.0.1", "[::1]"].includes(hostname)) return "A program on this computer";
    return /^https?:$/.test(protocol) ? host : `An app that opens ${protocol} links`;
  } catch {
    return "Unknown";
  }
}

function AllowPage() {
  const [query] = useState(() => location.search.slice(1));
  const params = new URLSearchParams(query);
  const id = params.get("client_id") ?? "";
  const [account, setAccount] = useState<Account | null>(null);
  const [name, setName] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(id ? null : "Nothing is asking to connect. Start from Claude or ChatGPT.");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!id) return;
    void whoAmI().then((found) => {
      if (!found) return location.replace(`${BASE}account/${location.search}`);
      setAccount(found);
      return send<{ client_name?: string }>("GET", `auth/oauth2/public-client?client_id=${encodeURIComponent(id)}`).then(
        (app) => setName(app.client_name || siteOf(id)),
        (error: Error) => setProblem(error.message),
      );
    });
  }, [id]);

  async function answer(accept: boolean) {
    setBusy(true);
    setProblem(null);
    try {
      const { url } = await send<{ url: string }>("POST", "auth/oauth2/consent", { accept, oauth_query: query });
      location.assign(url);
    } catch {
      setProblem("This request has expired. Go back to the app and connect again.");
      setBusy(false);
    }
  }

  return (
    <>
      <header className="bar">
        <h1>
          <a href={BASE}>Diagram Desk</a>
        </h1>
      </header>
      <main className="account">
        <section className="allow" aria-labelledby="allow-title">
          <h2 id="allow-title">Connect an app</h2>
          {name && account && (
            <>
              <dl>
                <div>
                  <dt>App</dt>
                  <dd className="app-name">{name}</dd>
                </div>
                <div>
                  <dt>From</dt>
                  <dd>{siteOf(id)}</dd>
                </div>
                <div>
                  <dt>Answer goes to</dt>
                  <dd>{answerGoesTo(params.get("redirect_uri") ?? "")}</dd>
                </div>
                <div>
                  <dt>Your account</dt>
                  <dd>{account.email}</dd>
                </div>
              </dl>
              <p>If you allow it, this app can:</p>
              <ul>
                <li>read every diagram you can open</li>
                <li>create diagrams in your account</li>
                <li>change diagrams you can edit</li>
              </ul>
              <p>
                It cannot delete diagrams, share them or see your password. What it reads is sent to the company that runs it.
                You can disconnect it at any time under My diagrams.
              </p>
              <p>Only allow this if you just started connecting it yourself.</p>
              <div className="allow-buttons">
                <button type="button" className="solid" disabled={busy} onClick={() => answer(true)}>
                  Allow
                </button>
                <button type="button" className="outline" disabled={busy} onClick={() => answer(false)}>
                  Do not allow
                </button>
              </div>
            </>
          )}
          {problem && (
            <p className="problem-note" role="alert">
              {problem}
            </p>
          )}
        </section>
      </main>
    </>
  );
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <AllowPage />
  </StrictMode>,
);
