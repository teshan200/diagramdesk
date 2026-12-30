import { useEffect, useRef, useState, type FormEvent } from "react";
import { ApiError, API, BASE, send, takeReturn } from "./api.ts";

type Step = "sign-in" | "sign-up" | "forgot" | "reset";

const HERE = `${BASE}account/`;
const titles: Record<Step, string> = {
  "sign-in": "Sign in",
  "sign-up": "Create an account",
  forgot: "Forgot your password?",
  reset: "Choose a new password",
};
const buttons: Record<Step, string> = {
  "sign-in": "Sign in",
  "sign-up": "Create account",
  forgot: "Send a link",
  reset: "Save password",
};

const BLOCKED = "This account is blocked. The terms, linked below, say why this happens and how to ask about it.";

function explain(code: string): string {
  switch (code.toLowerCase()) {
    case "throwaway_email":
      return "Temporary email addresses cannot be used here. Your GitHub account uses one.";
    case "unconfirmed_email":
      return "Confirm your email address on GitHub first, then try again.";
    case "token_expired":
    case "invalid_token":
      return "This link has expired or was already used. Ask for a new one below.";
    case "other_browser":
      return "Almost done. Sign in here with the password you chose, and we send a new link that works in this browser. If you did not create an account, close this page.";
    case "account_not_linked":
      return "Someone started an account with this address and never confirmed it. If it was you, sign in with its password. If not, choose a new password below to take it over.";
    case "change_elsewhere":
      return "Sign in to your account here, then open the link in that message again. If you did not ask for a new address, close this page.";
    case "blocked":
      return BLOCKED;
    case "access_denied":
      return "GitHub sign-in was cancelled.";
    default:
      return "Signing in did not work. Try again.";
  }
}

/** While developing, mail is kept here instead of being sent. */
export const TestOutbox = () =>
  import.meta.env.DEV && (
    <>
      {" "}
      <a href={`${API}outbox`} target="_blank" rel="noreferrer">
        Development: open the test outbox
      </a>
    </>
  );

export function SignIn({ forApp, token, error }: { forApp: boolean; token: string | null; error: string | null }) {
  const [step, setStep] = useState<Step>(token ? "reset" : "sign-in");
  const [ways, setWays] = useState<{ email: boolean; github: boolean } | null>(null);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState(error && explain(error));
  const [sent, setSent] = useState<string | null>(null);

  useEffect(() => {
    send<{ email: boolean; github: boolean }>("GET", "options").then(setWays, (reason: Error) => setProblem(reason.message));
  }, []);

  // The button that was pressed is gone after a change, so go to the new heading.
  const heading = useRef<HTMLHeadingElement>(null);
  const shown = useRef(step);
  useEffect(() => {
    if (shown.current !== step) heading.current!.focus();
    shown.current = step;
  }, [step]);

  function go(next: Step) {
    setStep(next);
    setProblem(null);
    setSent(null);
    setPassword("");
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setProblem(null);
    try {
      if (step === "sign-in") {
        await send("POST", "auth/sign-in/email", { email, password, callbackURL: HERE });
        location.replace(takeReturn() ?? HERE);
        return;
      }
      if (step === "sign-up") {
        await send("POST", "auth/sign-up/email", { name: email.split("@")[0], email, password, callbackURL: HERE });
        setSent(`We sent a link to ${email}. Open it in this browser to finish creating your account.`);
      }
      if (step === "forgot") {
        await send("POST", "auth/request-password-reset", { email, redirectTo: HERE });
        setSent(`If ${email} has an account, a link to choose a new password is on its way.`);
      }
      if (step === "reset") {
        await send("POST", "auth/reset-password", { newPassword: password, token });
        go("sign-in");
        setSent("Your new password is saved. Sign in with it.");
      }
    } catch (reason) {
      const failure = reason as ApiError;
      if (failure.code === "EMAIL_NOT_VERIFIED") {
        setSent(`Confirm your address first. We sent a new link to ${email}.`);
      } else if (failure.code === "INVALID_EMAIL_OR_PASSWORD") {
        setProblem("That email and password do not match an account.");
      } else if (failure.code === "BLOCKED") {
        setProblem(BLOCKED);
      } else if (failure.code === "TOO_MANY_GUESSES") {
        setProblem("Too many wrong passwords for this account. Try again in 15 minutes, or choose a new password with the link below.");
      } else if (failure.code === "INVALID_TOKEN") {
        go("forgot");
        setProblem(explain("invalid_token"));
      } else setProblem(failure.message);
    } finally {
      setBusy(false);
    }
  }

  async function withGitHub() {
    setBusy(true);
    try {
      const { url } = await send<{ url: string }>("POST", "auth/sign-in/social", {
        provider: "github",
        callbackURL: HERE,
        errorCallbackURL: HERE,
      });
      location.assign(url);
    } catch (reason) {
      setProblem((reason as Error).message);
      setBusy(false);
    }
  }

  const entering = step === "sign-in" || step === "sign-up";
  return (
    <section className="sign-in" aria-labelledby="sign-in-title">
      <h2 id="sign-in-title" ref={heading} tabIndex={-1}>{titles[step]}</h2>
      {entering && forApp && <p>An app wants to use your Diagram Desk account. Sign in first. You choose what happens on the next page.</p>}
      {entering && !forApp && <p>With an account you can save diagrams, share them by link and edit together. Drawing needs no account.</p>}
      {ways && !ways.email && !ways.github && <p role="alert">Accounts are not set up on this server yet.</p>}
      {ways?.github && entering && (
        <>
          <button type="button" className="outline wide" disabled={busy} onClick={withGitHub}>
            Continue with GitHub
          </button>
          {ways.email && <p className="or">or</p>}
        </>
      )}
      {ways?.email && (
        <form onSubmit={submit}>
          {step !== "reset" && (
            <label>
              Email
              <input
                type="email"
                name="email"
                autoComplete="email"
                required
                value={email}
                onChange={(event) => setEmail(event.target.value)}
              />
            </label>
          )}
          {step !== "forgot" && (
            <label>
              {step === "reset" ? "New password" : "Password"}
              <input
                type="password"
                name="password"
                autoComplete={step === "sign-in" ? "current-password" : "new-password"}
                required
                minLength={step === "sign-in" ? undefined : 10}
                maxLength={128}
                value={password}
                onChange={(event) => setPassword(event.target.value)}
              />
              {step !== "sign-in" && <small>At least 10 characters.</small>}
            </label>
          )}
          <button type="submit" className="solid wide" disabled={busy}>
            {buttons[step]}
          </button>
        </form>
      )}
      {/* Screen readers only notice messages that appear inside something already there. */}
      <div role="alert">{problem && <p className="problem-note">{problem}</p>}</div>
      <div role="status">
        {sent && (
          <p className="sent-note">
            {sent}
            <TestOutbox />
          </p>
        )}
      </div>
      {entering && (
        <p>
          The <a href={`${BASE}terms/`}>terms</a> apply when you use an account. <a href={`${BASE}privacy/`}>What is kept about you</a>
        </p>
      )}
      <p className="switch">
        {step === "sign-in" ? (
          <>
            <button type="button" onClick={() => go("sign-up")}>
              Create an account
            </button>
            <button type="button" onClick={() => go("forgot")}>
              Forgot your password?
            </button>
          </>
        ) : (
          <button type="button" onClick={() => go("sign-in")}>
            Back to sign in
          </button>
        )}
      </p>
    </section>
  );
}
