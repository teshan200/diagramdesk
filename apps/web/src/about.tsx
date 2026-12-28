import "@fontsource-variable/atkinson-hyperlegible-next";
import "./styles.css";
import "./account.css";
import { StrictMode, useEffect, useId, useRef, useState, type FormEvent } from "react";
import { createRoot } from "react-dom/client";
import { ApiError, BASE, hasServer, send } from "./api.ts";

const REPOSITORY = "https://github.com/teshan200/diagramdesk";
const MAX_MESSAGE = 5000;

function MessageForm() {
  const [state, setState] = useState<"writing" | "sending" | "sent">("writing");
  const [problem, setProblem] = useState<string | null>(null);
  const done = useRef<HTMLParagraphElement>(null);
  const id = useId();
  useEffect(() => {
    // The button that had the focus is gone.
    if (state === "sent") done.current!.focus();
  }, [state]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = Object.fromEntries(new FormData(event.currentTarget));
    setProblem(null);
    setState("sending");
    try {
      await send("POST", "messages", fields);
      setState("sent");
    } catch (error) {
      const tooMany = error instanceof ApiError && error.status === 429;
      setProblem(tooMany ? "Too many messages were sent. Try again in an hour." : (error as Error).message);
      setState("writing");
    }
  }

  if (state === "sent") {
    return (
      <p ref={done} tabIndex={-1} className="sent-note">
        Your message was sent.
      </p>
    );
  }
  return (
    <form className="message" onSubmit={submit}>
      <label>
        Name (optional)
        <input name="name" autoComplete="name" maxLength={80} />
      </label>
      <label>
        Email (only if you want an answer)
        <input name="email" type="email" autoComplete="email" maxLength={254} />
      </label>
      <label>
        Message
        <textarea name="message" rows={7} required maxLength={MAX_MESSAGE} aria-describedby={`${id}-note`} />
      </label>
      <p id={`${id}-note`}>
        <small>
          This is sent as an email and not saved on this site. <a href={`${BASE}privacy/`}>Privacy</a>
        </small>
      </p>
      <button type="submit" className="solid" disabled={state === "sending"}>
        {state === "sending" ? "Sending" : "Send message"}
      </button>
      {problem && (
        <p className="problem-note" role="alert">
          {problem}
        </p>
      )}
    </form>
  );
}

function AboutPage() {
  const [hasForm, setHasForm] = useState(false);
  useEffect(() => {
    if (!hasServer) return;
    send<{ form: boolean }>("GET", "about").then(
      ({ form }) => setHasForm(form),
      () => {
        // GitHub still works as a way to get in touch.
      },
    );
  }, []);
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
        <h2>About and contact</h2>
        <p>
          Diagram Desk is an editor for PlantUML diagrams, where the code and the drawing stay connected. It is open source under
          the MIT licence, so you can <a href={REPOSITORY}>read the code</a>, change it and run your own copy.
        </p>

        <section aria-labelledby="who">
          <h3 id="who">Who makes it</h3>
          <p>
            Diagram Desk is made by Teshan Pamodya, who is <a href="https://github.com/teshan200">teshan200 on GitHub</a>.
          </p>
          <p>
            The PlantUML engine does the drawing. Diagram Desk is an independent project and is not affiliated with PlantUML,
            Anthropic or OpenAI.
          </p>
        </section>

        <section aria-labelledby="contact">
          <h3 id="contact">Contact</h3>
          <p>
            To report a problem or suggest something, <a href={`${REPOSITORY}/issues`}>open an issue on GitHub</a>. Issues are
            public, and you need a GitHub account.
          </p>
          {hasForm && (
            <>
              <p>For anything private, write here.</p>
              <MessageForm />
            </>
          )}
        </section>
      </main>
    </>
  );
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <AboutPage />
  </StrictMode>,
);
