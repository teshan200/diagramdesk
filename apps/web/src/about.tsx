import { StrictMode, useEffect, useId, useRef, useState, type FormEvent } from "react";
import { createRoot } from "react-dom/client";
import { ApiError, BASE, hasServer, send, viewLink } from "./api.ts";

const REPOSITORY = "https://github.com/teshan200/diagramdesk";
const MAX_MESSAGE = 5000;

/** Someone came here from a shared diagram to report it. */
const reported = /^[\w-]{1,40}$/.exec(new URLSearchParams(location.search).get("report") ?? "")?.[0];

function MessageForm({ diagram }: { diagram?: string }) {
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
      await send("POST", "messages", { ...fields, diagram });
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
        {diagram ? "Your report was sent. Whoever runs this site will look at the diagram." : "Your message was sent."}
      </p>
    );
  }
  return (
    <form className="message" onSubmit={submit}>
      {!diagram && (
        <label>
          Name (optional)
          <input name="name" autoComplete="name" maxLength={80} />
        </label>
      )}
      <label>
        Email (only if you want an answer)
        <input name="email" type="email" autoComplete="email" maxLength={254} />
      </label>
      <label>
        {diagram ? "What is wrong with it" : "Message"}
        <textarea name="message" rows={7} required maxLength={MAX_MESSAGE} aria-describedby={`${id}-note`} />
      </label>
      <p id={`${id}-note`}>
        <small>
          {diagram ? "Only the people who run this site see this. This site keeps it until they have handled it, for 90 days at most." : "This is sent as an email and not saved on this site."}{" "}
          <a href={`${BASE}privacy/`}>Privacy</a>
        </small>
      </p>
      <button type="submit" className="solid" disabled={state === "sending"}>
        {state === "sending" ? "Sending" : diagram ? "Send report" : "Send message"}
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
  const [forms, setForms] = useState<{ form: boolean; reports: boolean } | null>(null);
  useEffect(() => {
    if (!hasServer) return;
    send<{ form: boolean; reports: boolean }>("GET", "about").then(
      setForms,
      () => {
        // GitHub still works as a way to get in touch.
        setForms({ form: false, reports: false });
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
        {reported && hasServer ? <Report diagram={reported} hasForm={forms && forms.reports} /> : <About hasForm={Boolean(forms?.form)} />}
      </main>
    </>
  );
}

function Report({ diagram, hasForm }: { diagram: string; hasForm: boolean | null }) {
  return (
    <>
      <h2>Report a diagram</h2>
      <p>
        This is about <a href={viewLink(diagram)}>{viewLink(diagram)}</a>. The <a href={`${BASE}terms/`}>terms</a> list what is
        not allowed. The owner of the diagram is not told who reported it.
      </p>
      {hasForm && <MessageForm diagram={diagram} />}
      {hasForm === false && (
        <p>
          This copy of Diagram Desk has no contact form. The <a href={`${BASE}privacy/`}>privacy page</a> says who to write to.
        </p>
      )}
    </>
  );
}

function About({ hasForm }: { hasForm: boolean }) {
  return (
    <>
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
    </>
  );
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <AboutPage />
  </StrictMode>,
);
