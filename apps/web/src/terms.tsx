import { StrictMode, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { BASE, hasServer, send } from "./api.ts";

/** Change this together with the text below. */
const CHANGED = "30 December 2026";
const LICENCE = "https://github.com/teshan200/diagramdesk/blob/main/LICENSE";

function WithServer() {
  const [facts, setFacts] = useState<{ operator: string | null; form: boolean } | null>(null);
  useEffect(() => {
    // The terms hold whether or not this answers.
    send<{ operator: string | null; form: boolean }>("GET", "about").then(setFacts, () => {});
  }, []);
  return (
    <>
      {facts?.operator && <p>This site is run by {facts.operator}.</p>}

      <section aria-labelledby="yours">
        <h3 id="yours">Your diagrams</h3>
        <ul>
          <li>What you make stays yours. The site only stores it, and shows it to the people you share it with.</li>
          <li>You are responsible for what you save and share, and for what an app you connect does in your account.</li>
          <li>
            Keep a copy of anything important. Under <a href={`${BASE}account/`}>My diagrams</a> you can download everything you own
            in one file.
          </li>
        </ul>
      </section>

      <section aria-labelledby="not">
        <h3 id="not">What is not allowed</h3>
        <ul>
          <li>Anything against the law, and links to it.</li>
          <li>Threats, harassment, and calls for violence or hatred.</li>
          <li>Sexual content that involves children, in any form.</li>
          <li>Other people's private details, such as addresses, passwords or health records, without their permission.</li>
          <li>Work that someone else holds the rights to, when they have not allowed it.</li>
          <li>Pretending to be someone else, and links meant to trick people out of passwords or money.</li>
          <li>Trying to break the site, slow it down for others, or open diagrams that are not shared with you.</li>
          <li>Making many accounts to get around a limit or a block.</li>
        </ul>
      </section>

      <section aria-labelledby="then">
        <h3 id="then">What happens then</h3>
        <ul>
          <li>A diagram can be taken down. Its owner keeps it, but can no longer share it.</li>
          <li>A diagram that is against the law can be deleted.</li>
          <li>
            An account that keeps breaking these terms, or breaks them badly, can be blocked. It is signed out, and nobody can open
            what it shared.
          </li>
          <li>
            If you think this was a mistake, {facts?.form ? <>write through the <a href={`${BASE}about/`}>contact form</a></> : <>the <a href={`${BASE}privacy/`}>privacy page</a> says who to write to</>}.
            Give the link of the diagram or the email address of the account.
          </li>
        </ul>
      </section>

      <section aria-labelledby="report">
        <h3 id="report">Reporting a diagram</h3>
        <p>Open the diagram and choose Report, next to where it says that you can only view it. You do not need an account.</p>
      </section>

      <section aria-labelledby="promise">
        <h3 id="promise">What is not promised</h3>
        <p>
          The site is free and comes as it is. It can have mistakes, be out of reach, change or close. As far as the law allows,
          whoever runs it is not liable for what that costs you. Nothing here takes away rights that the law gives you.
        </p>
        <p>
          If these terms change, the date above changes too. You can stop at any time by deleting your account under{" "}
          <a href={`${BASE}account/`}>My diagrams</a>.
        </p>
      </section>
    </>
  );
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <header className="bar">
      <h1>
        <a href={BASE}>Diagram Desk</a>
      </h1>
      <a className="bar-button bar-end" href={`${BASE}edit/`}>
        Editor
      </a>
    </header>
    <main className="account connect">
      <h2>Terms</h2>
      {hasServer ? (
        <>
          <p>What you can expect here, and what is expected of you. Last changed {CHANGED}.</p>
          <WithServer />
        </>
      ) : (
        <p>
          This copy of Diagram Desk has no accounts and stores nothing, so there is little to agree on. The software comes as it is,
          without any warranty, under the <a href={LICENCE}>MIT licence</a>.
        </p>
      )}
    </main>
  </StrictMode>,
);
