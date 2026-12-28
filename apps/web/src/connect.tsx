import "@fontsource-variable/atkinson-hyperlegible-next";
import "@fontsource/commit-mono";
import "./styles.css";
import "./account.css";
import { StrictMode, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { BASE, hasServer } from "./api.ts";

const ADDRESS = `${location.origin}${BASE}mcp`;
const isLocal = ["localhost", "127.0.0.1"].includes(location.hostname);

function CopyLine({ label, text }: { label: string; text: string }) {
  const [copied, setCopied] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  async function copy() {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      input.current!.select();
    }
  }
  return (
    <div className="copy-line">
      <input ref={input} readOnly aria-label={label} value={text} onFocus={(event) => event.target.select()} />
      <button type="button" className="outline" aria-label={`Copy ${label.toLowerCase()}`} onClick={copy}>
        {copied ? "Copied" : "Copy"}
      </button>
    </div>
  );
}

function ConnectPage() {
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
      <main className="account connect">
        <h2>Use with Claude and ChatGPT</h2>
        {!hasServer ? (
          <p>This copy of Diagram Desk has no accounts, so apps cannot connect to it. The editor works without them.</p>
        ) : (
          <>
            <p>
              Ask Claude or ChatGPT for a diagram and it is saved to your account. Ask for a change and it appears in your open
              editor, marked in red. You need a Diagram Desk account.
            </p>
            <p>Connector address</p>
            <CopyLine label="Connector address" text={ADDRESS} />
            {isLocal && (
              <p>
                This copy runs on your own computer. The Claude and ChatGPT websites cannot reach it, but Claude Code can.
              </p>
            )}
            <section aria-labelledby="claude">
              <h3 id="claude">Claude</h3>
              <ol>
                <li>
                  Open <a href="https://claude.ai/customize/connectors">Connectors in Claude</a>.
                </li>
                <li>Choose Add, then Add custom connector.</li>
                <li>Paste the connector address, choose Continue, then Add.</li>
                <li>Choose Connect. Sign in to Diagram Desk and allow it.</li>
              </ol>
            </section>
            <section aria-labelledby="chatgpt">
              <h3 id="chatgpt">ChatGPT</h3>
              <p>
                OpenAI lists custom servers for Business, Enterprise and Edu workspaces, on the web. An admin may have to add it.
              </p>
              <ol>
                <li>
                  Open <a href="https://chatgpt.com/plugins">Plugins in ChatGPT</a>.
                </li>
                <li>Choose the plus button, then Add custom MCP server.</li>
                <li>Give it a name, paste the connector address and choose OAuth.</li>
                <li>Choose Create as a plugin, then install it.</li>
                <li>In a new chat, type @ and pick it. Sign in to Diagram Desk and allow it.</li>
              </ol>
            </section>
            <section aria-labelledby="claude-code">
              <h3 id="claude-code">Claude Code</h3>
              <p>Run this, then type /mcp in Claude Code to sign in.</p>
              <CopyLine label="Command" text={`claude mcp add --transport http diagramdesk ${ADDRESS}`} />
            </section>
            <section aria-labelledby="limits">
              <h3 id="limits">What a connected app can do</h3>
              <p>
                It can read, create and change your diagrams. It cannot delete or share them. The diagrams it reads are sent to
                Anthropic or OpenAI as part of your chat. Disconnect it under{" "}
                <a href={`${BASE}account/`}>My diagrams</a>.
              </p>
            </section>
          </>
        )}
      </main>
    </>
  );
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <ConnectPage />
  </StrictMode>,
);
