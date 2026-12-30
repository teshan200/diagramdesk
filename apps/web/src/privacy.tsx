import { StrictMode, useEffect, useState, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { BASE, hasServer, send } from "./api.ts";

/** Change this together with the text below. */
const CHANGED = "30 December 2026";
const ISSUES = "https://github.com/teshan200/diagramdesk/issues";

interface About {
  operator: string | null;
  contact: string | null;
  backupDays: number;
  form: boolean;
  reports: boolean;
  /** New passwords are looked up in a list of leaked ones. */
  checksLeaks: boolean;
}
interface Ways {
  email: boolean;
  github: boolean;
}

function Contact({ contact }: { contact: string }) {
  if (/^https?:\/\//.test(contact)) return <a href={contact}>{contact}</a>;
  return contact.includes("@") ? <a href={`mailto:${contact}`}>{contact}</a> : contact;
}

function Kept({ what, children }: { what: string; children: ReactNode }) {
  return (
    <div>
      <dt>{what}</dt>
      <dd>{children}</dd>
    </div>
  );
}

const inThisBrowser = (
  <p>
    Drawings are made in your browser. The code you type is not sent anywhere. Your last sheet is kept in this browser, so it is
    there when you come back. Clearing this site's data in your browser removes it.
  </p>
);

/** The copy on GitHub Pages, which only serves files. */
function WithoutServer() {
  return (
    <>
      <p>This copy of Diagram Desk has no accounts and no server of its own.</p>
      {inThisBrowser}
      <p>
        There are no cookies, ads or visitor statistics. GitHub hosts these pages, and{" "}
        <a href="https://docs.github.com/en/pages/getting-started-with-github-pages/what-is-github-pages">
          records the IP addresses of visitors
        </a>{" "}
        for security. Diagram Desk does not see them.
      </p>
      <p>
        Questions can go to the <a href={ISSUES}>project's issues on GitHub</a>, which are public.
      </p>
    </>
  );
}

function WithServer({ about, ways }: { about: About; ways: Ways }) {
  const { operator, contact, backupDays, form, reports, checksLeaks } = about;
  return (
    <>
      <p>
        {operator ? `This site is run by ${operator}. ` : ""}
        {contact ? (
          <>
            For questions, or a copy of what is kept about you, write to <Contact contact={contact} />.
          </>
        ) : form ? (
          <>
            For questions, or a copy of what is kept about you, use the <a href={`${BASE}about/`}>contact form</a>.
          </>
        ) : (
          "Whoever runs this copy of Diagram Desk has not given an address for questions yet."
        )}
      </p>

      <section aria-labelledby="without">
        <h3 id="without">Without an account</h3>
        {inThisBrowser}
        <p>
          There are no ads, no visitor statistics and no cookies until you sign in. The server uses your IP address to slow down
          abuse. It only holds the address in memory and never saves it. Its log
          notes when a request came, what kind it was and how it went, but not who made it or for which diagram. The company that hosts the server may
          keep its own records of visits.
        </p>
        {form && (
          <p>
            What you write in the <a href={`${BASE}about/`}>contact form</a>, with your name and email address if you give them,
            is sent as an email to whoever runs this site. It passes through a mail service and is not saved here.
          </p>
        )}
        {reports && (
          <p>
            A report about a diagram, with your email address if you give it, goes to whoever runs this site and may be sent to them
            as an email. This site keeps it until they have handled it, for 90 days at most.
          </p>
        )}
      </section>

      <section aria-labelledby="with">
        <h3 id="with">With an account</h3>
        <dl className="kept">
          <Kept what="Email address">
            For signing in{ways.email && ", confirming your account, choosing a new password and telling you when one of these changes"}.
            Kept until you {ways.email && "change it or "}delete your account. People you share with never see it, but whoever runs
            this site can.
          </Kept>
          {ways.email && (
            <Kept what="Password">
              Kept in scrambled form only. Nobody can read it back, including whoever runs this site.
              {checksLeaks && (
                <>
                  {" "}
                  When you choose one, this site asks <a href="https://haveibeenpwned.com/Passwords">Have I Been Pwned</a> whether
                  it is known from a leak. It sends 5 of the 40 characters of another scrambled form, which many passwords share,
                  and nothing about you.
                </>
              )}
            </Kept>
          )}
          {ways.github && (
            <Kept what="GitHub account number">
              Only if you sign in with GitHub. GitHub also sends your name and picture, which are not kept. Diagram Desk cannot
              open your repositories.
            </Kept>
          )}
          <Kept what="Sign-ins">
            One cookie keeps you signed in. It runs out 30 days after your last visit, or when you sign out.
            {ways.email && " Another one marks this browser as yours for 180 days, so that strangers guessing your password cannot lock you out. A third one, for up to a week, makes sure that you confirm a new account yourself."}
          </Kept>
          <Kept what="Diagrams">
            What you save, with earlier versions, their times and who made them. Kept until you delete the diagram.
          </Kept>
          <Kept what="Connected apps">The name of each app you allow, and when. Kept until you disconnect it.</Kept>
          <Kept what="Takedowns and blocks">
            If whoever runs this site looks up, takes down or deletes a diagram of yours, or blocks your account, a note of what was
            done, when, why and by whom. Kept for a year.
          </Kept>
        </dl>
        {ways.email && <p>A new account whose email address is not confirmed is deleted after about a week.</p>}
      </section>

      <section aria-labelledby="who">
        <h3 id="who">Who can see your diagrams</h3>
        <ul>
          <li>Only you, until you share one.</li>
          <li>With a view link, anyone who has it can see the diagram as it is now.</li>
          <li>With an edit link, people can also see earlier versions, including text you have since removed.</li>
          <li>
            If you connect Claude or ChatGPT, the diagrams it opens go to Anthropic or OpenAI. Their own privacy terms apply
            there.
          </li>
          <li>
            Anyone who can open a diagram can report it. Whoever runs this site may then look at it, and take it down if it breaks
            the <a href={`${BASE}terms/`}>terms</a>.
          </li>
          <li>Diagrams are not encrypted on the server, so whoever runs it could read them. Do not put passwords in a diagram.</li>
        </ul>
        <p>
          Nothing is sold or used for advertising.
          {ways.email && " The mail service that delivers sign-in messages receives your email address. If a message cannot be delivered, the address may also appear in the server's error log."}
        </p>
      </section>

      <section aria-labelledby="delete">
        <h3 id="delete">Taking a copy, and deleting</h3>
        <p>
          Under <a href={`${BASE}account/`}>My diagrams</a> you can download every diagram you own in one file. You can also delete
          a diagram there, or your whole account. It is gone from the site at once, with its history.
          {backupDays > 0 && ` Backup copies are kept for about ${backupDays} days, and then it is gone from those too.`}
        </p>
        <p>
          Changes you made to other people's diagrams stay in them, no longer connected to you. Copies that others made of your
          diagrams stay with them.
        </p>
        <p>A blocked account cannot sign in to do this. Ask whoever runs this site to delete it.</p>
      </section>
    </>
  );
}

function PrivacyPage() {
  const [facts, setFacts] = useState<{ about: About; ways: Ways } | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  useEffect(() => {
    if (!hasServer) return;
    Promise.all([send<About>("GET", "about"), send<Ways>("GET", "options")]).then(
      ([about, ways]) => setFacts({ about, ways }),
      (error: Error) => setProblem(error.message),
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
        <h2>Privacy</h2>
        <p>What this site keeps about you, who can see it, and how to remove it. Last changed {CHANGED}.</p>
        {!hasServer ? <WithoutServer /> : facts ? <WithServer {...facts} /> : problem && <p role="alert">{problem}</p>}
      </main>
    </>
  );
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <PrivacyPage />
  </StrictMode>,
);
