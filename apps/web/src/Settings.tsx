import { useEffect, useLayoutEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { ApiError, BASE, readAccount, readEverything, send, type Account, type AccountFacts } from "./api.ts";
import { download } from "./export.ts";
import { TestOutbox } from "./SignIn.tsx";

const HERE = `${BASE}account/`;

function explain({ code, message }: ApiError): string {
  if (code === "INVALID_PASSWORD") return "That is not your password.";
  if (code === "SESSION_EXPIRED" || code === "SESSION_NOT_FRESH") return "Sign out and in again first, so we know it is you.";
  return message;
}

interface SettingProps {
  name: string;
  /** How it is now. */
  now: ReactNode;
  /** The word on the button, and all of what it does for screen readers. */
  action?: [short: string, full: string];
  /** What to ask before doing it. Without this, the button does it at once. */
  fields?: ReactNode;
  confirm?: string;
  /** Returns what to say afterwards. */
  onDo(given: Record<string, string>): Promise<ReactNode>;
}

/** One line of the settings, with the form that opens below it. */
function Setting({ name, now, action, fields, confirm, onDo }: SettingProps) {
  const heading = useRef<HTMLHeadingElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [said, setSaid] = useState<ReactNode>(null);
  const [problem, setProblem] = useState<string | null>(null);

  // A button that has nothing left to do goes away, and must not take the focus with it.
  const canAct = Boolean(action);
  const couldAct = useRef(canAct);
  useLayoutEffect(() => {
    if (couldAct.current && !canAct && document.activeElement === document.body) heading.current!.focus();
    couldAct.current = canAct;
  }, [canAct]);

  function close() {
    setOpen(false);
    setProblem(null);
    button.current?.focus();
  }
  async function run(given: Record<string, string> = {}) {
    if (busy) return;
    setBusy(true);
    setSaid(null);
    setProblem(null);
    try {
      const done = await onDo(given);
      close();
      setSaid(done);
    } catch (error) {
      setProblem(explain(error as ApiError));
    } finally {
      setBusy(false);
    }
  }
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void run(Object.fromEntries(new FormData(event.currentTarget)) as Record<string, string>);
  }
  function press() {
    if (!fields) return void run();
    setSaid(null);
    if (open) close();
    else setOpen(true);
  }

  return (
    <li>
      <h4 ref={heading} tabIndex={-1}>
        {name}
      </h4>
      <span className="setting-now">{now}</span>
      {action && (
        <button ref={button} type="button" aria-label={action[1]} aria-expanded={fields ? open : undefined} onClick={press}>
          {action[0]}
        </button>
      )}
      <div className="setting-more">
        {open && (
          <form onSubmit={submit}>
            {fields}
            <button type="submit" className="solid" disabled={busy}>
              {confirm}
            </button>{" "}
            <button type="button" className="outline" onClick={close}>
              Cancel
            </button>
          </form>
        )}
        <div role="alert">{problem && <p className="problem-note">{problem}</p>}</div>
        <div role="status">{said && <p className="sent-note">{said}</p>}</div>
      </div>
    </li>
  );
}

const Password = ({ label = "Password", name = "password", first = false }) => (
  <label>
    {label}
    <input type="password" name={name} autoComplete="current-password" required maxLength={128} autoFocus={first} />
  </label>
);

export function Settings({ account, owned }: { account: Account; owned: number | undefined }) {
  const { email } = account;
  const [facts, setFacts] = useState<AccountFacts | null>(null);
  const [problem, setProblem] = useState<string | null>(null);

  const refresh = () => readAccount().then(setFacts, (error: Error) => setProblem(error.message));
  useEffect(() => void refresh(), []);

  async function signOut() {
    try {
      await send("POST", "auth/sign-out", {});
      location.reload();
    } catch (error) {
      setProblem((error as Error).message);
    }
  }

  async function changeAddress({ newEmail = "", password }: Record<string, string>) {
    if (newEmail.toLowerCase() === email) throw new ApiError(400, "This is your address already.");
    await send("POST", "auth/change-email", { newEmail, password, callbackURL: `${HERE}?address=new` });
    return (
      <>
        We sent a link to {newEmail}. Open it in this browser within an hour. Until then, your address stays as it is.
        <TestOutbox />
      </>
    );
  }
  async function changePassword({ currentPassword, newPassword }: Record<string, string>) {
    await send("POST", "auth/change-password", { currentPassword, newPassword, revokeOtherSessions: true });
    await refresh();
    return "Your new password is saved, and other devices are signed out. Connected apps stay connected.";
  }
  async function addPassword() {
    await send("POST", "auth/request-password-reset", { email, redirectTo: HERE });
    return (
      <>
        We sent a link to {email}. Open it within 30 minutes to choose a password. After that you sign in again, and connect your
        apps again.
        <TestOutbox />
      </>
    );
  }

  return (
    <section className="settings" aria-labelledby="account-title">
      <div className="account-head">
        <h3 id="account-title">Account</h3>
        <button type="button" className="outline" onClick={signOut}>
          Sign out
        </button>
      </div>
      <div role="alert">{problem && <p className="problem-note">{problem}</p>}</div>
      {facts && (
        <ul className="setting-list">
          <Setting
            name="Email address"
            now={email}
            action={facts.mail ? ["Change", "Change email address"] : undefined}
            fields={
              <>
                <label>
                  New email address
                  <input type="email" name="newEmail" autoComplete="email" required autoFocus />
                </label>
                {facts.password && <Password />}
              </>
            }
            confirm="Send a link"
            onDo={changeAddress}
          />
          {facts.password ? (
            <Setting
              name="Password"
              now={facts.github ? "Set. You can sign in with GitHub too." : "Set"}
              action={["Change", "Change password"]}
              fields={
                <>
                  <input type="text" name="username" autoComplete="username" value={email} readOnly hidden />
                  <Password label="Current password" name="currentPassword" first />
                  <label>
                    New password
                    <input type="password" name="newPassword" autoComplete="new-password" required minLength={10} maxLength={128} />
                    <small>At least 10 characters.</small>
                  </label>
                </>
              }
              confirm="Save password"
              onDo={changePassword}
            />
          ) : (
            facts.mail && <Setting name="Password" now="None. You sign in with GitHub." action={["Add", "Add a password"]} onDo={addPassword} />
          )}
          <Setting
            name="Other devices"
            now={facts.elsewhere ? `Signed in on ${facts.elsewhere} more` : "Not signed in anywhere else"}
            action={facts.elsewhere ? ["Sign out", "Sign out other devices"] : undefined}
            onDo={async () => {
              await send("POST", "auth/revoke-other-sessions", {});
              await refresh();
              return "Signed out everywhere else.";
            }}
          />
          <Setting
            name="Your diagrams"
            now={owned ? "All that you own, as .puml files in one .zip" : "None yet"}
            action={owned ? ["Download", "Download all diagrams"] : undefined}
            onDo={async () => {
              download(await readEverything(), "diagrams.zip");
              return "Downloaded.";
            }}
          />
          <Setting
            name="This account"
            now={<a href={`${BASE}privacy/`}>What is kept about you</a>}
            action={["Delete", "Delete account"]}
            fields={
              <>
                <p>This deletes your account and every diagram you own, for everyone. It cannot be undone.</p>
                {facts.password && <Password first />}
              </>
            }
            confirm="Delete my account"
            onDo={async ({ password }) => {
              await send("POST", "auth/delete-user", password ? { password } : {});
              location.reload();
              return null;
            }}
          />
        </ul>
      )}
    </section>
  );
}
