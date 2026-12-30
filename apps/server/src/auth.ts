import { cimd, type CimdOptions } from "@better-auth/cimd";
import { fetchClientMetadataResource } from "@better-auth/cimd/node";
import { mcp, requireMcpAuth } from "@better-auth/mcp";
import { betterAuth, type BetterAuthOptions } from "better-auth";
import { APIError, createAuthMiddleware, getSessionFromCtx } from "better-auth/api";
import { hashPassword, verifyJWT, verifyPassword } from "better-auth/crypto";
import { getMigrations } from "better-auth/db/migration";
import { jwt } from "better-auth/plugins";
import { AsyncLocalStorage } from "node:async_hooks";
import { createHmac, timingSafeEqual } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import { setTimeout as sleep } from "node:timers/promises";
import { isThrowaway } from "./email-rules.ts";
import { AdminCodes } from "./codes.ts";
import { gate, Guesses } from "./guesses.ts";
import type { SendMail } from "./mail.ts";

/** The app puts the caller's real address here, replacing anything sent in. */
export const ADDRESS_HEADER = "x-diagramdesk-address";

export interface AuthOptions {
  db: DatabaseSync;
  /** The site's public address. */
  url: string;
  secret: string;
  /** Without a way to send mail, addresses cannot be confirmed, so email sign-in is off. */
  sendMail?: SendMail;
  github?: { clientId: string; clientSecret: string };
  blockedDomains?: string[];
  limited: boolean;
  onUserDeleted(id: string): void;
  isBlocked(user: string): boolean;
  /** Addresses of the people who may open the admin page. */
  admins?: string[];
  /** Whether a password is known from a leak. Without it, new passwords are not looked up. */
  isLeaked?: (password: string) => Promise<boolean>;
  /** Reads how an app describes itself, from the address that is its id. Replaced in tests. */
  fetchAppDetails?: CimdOptions["fetchClientMetadataResource"];
}

/** An app acting for someone who allowed it to. */
export interface ConnectedCaller {
  user: string;
  client: string;
}
export interface ConnectedApp {
  id: string;
  name: string;
  since: number;
}
/** What the settings of an account need to know about it. */
export interface AccountFacts {
  password: boolean;
  github: boolean;
  /** Browsers that are signed in, besides the one that asks. */
  elsewhere: number;
  /** Without a mail service, neither the address nor a first password can be set. */
  mail: boolean;
}

/** The one thing a connected app can be allowed: reading and changing diagrams. */
const SCOPE = "diagrams";
const MINUTES = 60;
/** Without a password, someone must have signed in this recently to change or delete the account. */
const FRESH = 60 * MINUTES;
/** Sign-ups that were never confirmed are deleted after this. */
const UNCONFIRMED_DAYS = 7;
const BLOCKED = "This account is blocked.";
const THROWAWAY = "Temporary email addresses cannot be used here. Use one you will keep.";
const LEAKED = "This password is on a list of leaked passwords, which others try first. Choose another one.";
const SHORTEST_PASSWORD = 10;
const LONGEST_PASSWORD = 128;
/** Where a new password is chosen, and what it is called there. */
const NEW_PASSWORD: Record<string, string> = { "/sign-up/email": "password", "/change-password": "newPassword", "/reset-password": "newPassword" };

/** Takes away everything an app was given, or everything all apps were given. */
function disconnectApps(db: DatabaseSync, user: string, client: string | null) {
  for (const table of ["oauthAccessToken", "oauthRefreshToken", "oauthConsent"]) {
    db.prepare(`DELETE FROM "${table}" WHERE "userId" = ?1 AND (?2 IS NULL OR "clientId" = ?2)`).run(user, client);
  }
}

/** Ends every session of an account, and what its connected apps may do. */
export function signOutEverywhere(db: DatabaseSync, user: string) {
  db.prepare(`DELETE FROM "session" WHERE "userId" = ?`).run(user);
  disconnectApps(db, user, null);
}

/** Marks a browser that has been in an account. See Guesses. */
const KNOWN_BROWSER = "diagramdesk.known_browser";
const KNOWN_DAYS = 180;
/**
 * Marks a browser whose user chose or knows the password of an account that is not
 * confirmed yet. Only there does the link in the mail work. Otherwise a stranger
 * could sign up with someone's address, wait for them to open the link, and then
 * get in with the password only the stranger knows.
 */
const SIGNED_UP_HERE = "diagramdesk.signed_up_here";
/** Checking a password is heavy on purpose. More at once would only slow down everything else. */
const PASSWORDS_AT_ONCE = 2;
const PASSWORDS_WAITING = 50;
/** These answers take at least this long, so that their timing does not show who has an account. */
const QUIET_PATHS = /\/(?:request-password-reset|sign-up\/email|change-email)$/;
const QUIET_TIME = 250;
/** How long a stopping server waits for mail that is still being sent. */
const LAST_MAIL = 10_000;

export async function createAuth(given: AuthOptions) {
  const { db, url, secret, sendMail, github, blockedDomains, limited, onUserDeleted, isBlocked, isLeaked, admins = [] } = given;
  const resource = `${url}/mcp`;

  const disconnect = (user: string, client: string | null) => disconnectApps(db, user, client);

  // Mail is sent after the answer, or the wait for it would show who has an account.
  const mailing = new Set<Promise<unknown>>();
  const inBackground = (task: Promise<unknown>) => {
    mailing.add(task);
    void task.finally(() => mailing.delete(task));
  };

  const guesses = new Guesses(secret);
  const passwords = gate(PASSWORDS_AT_ONCE, PASSWORDS_WAITING);
  /** What is known about the request being answered. */
  const visit = new AsyncLocalStorage<{ knownBrowser: boolean }>();
  const checked = async <T>(work: () => Promise<T>): Promise<T> => {
    const answer = await passwords(work, visit.getStore()?.knownBrowser);
    if (answer === null) throw new APIError("SERVICE_UNAVAILABLE", { code: "BUSY", message: "Many people are signing in right now. Try again in a moment." });
    return answer;
  };
  /** Requests that chose a new password, with the address of the account. */
  const resets = new WeakMap<Request, string>();

  const signedUp = (user: string) => createHmac("sha256", secret).update(`signed up here\n${user}`).digest("base64url");
  const userAt = (email: string) => db.prepare(`SELECT "id", "emailVerified" AS confirmed FROM "user" WHERE "email" = ?`).get(email.toLowerCase());

  const send = async (to: string, subject: string, ...lines: string[]) => {
    try {
      await sendMail!({ to, subject, text: `${lines.join("\n\n")}\n\nDiagram Desk\n${url}\n` });
    } catch (error) {
      // Answers must not reveal which addresses have accounts, so failures stay in the log.
      console.error("Could not send mail:", error);
    }
  };
  const passwordOf = (user: string) => db.prepare(`SELECT "password" FROM "account" WHERE "userId" = ? AND "providerId" = 'credential'`).get(user)?.password as string | null | undefined;
  const wrongPassword = () => new APIError("BAD_REQUEST", { code: "INVALID_PASSWORD", message: "That is not the password of this account." });

  /** What a link in a mail says. Null when it is not from this server, or too old. */
  const readLink = (token: unknown) => verifyJWT<{ email?: string; updateTo?: string; userId?: string }>(String(token), secret);

  const options = {
    appName: "Diagram Desk",
    baseURL: url,
    basePath: "/api/auth",
    secret,
    database: db,
    trustedOrigins: [url],
    telemetry: { enabled: false },
    emailAndPassword: {
      enabled: Boolean(sendMail),
      requireEmailVerification: true,
      minPasswordLength: SHORTEST_PASSWORD,
      maxPasswordLength: LONGEST_PASSWORD,
      revokeSessionsOnPasswordReset: true,
      resetPasswordTokenExpiresIn: 30 * MINUTES,
      // Whoever knew the old password may have connected an app.
      onPasswordReset: async ({ user }, request) => {
        disconnect(user.id, null);
        if (request) resets.set(request, user.email);
      },
      password: {
        hash: (password) => checked(() => hashPassword(password)),
        verify: (given) => checked(() => verifyPassword(given)),
      },
      sendResetPassword: ({ user, url: link }) =>
        send(
          user.email,
          "Choose a new password",
          "Open this link within 30 minutes to choose a new password:",
          link,
          "If you did not ask for this, ignore this message. Your password stays the same.",
        ),
      onExistingUserSignUp: ({ user }) =>
        send(
          user.email,
          "You already have an account",
          "Someone tried to create a Diagram Desk account with this address, but it already has one.",
          `If that was you, sign in here, or choose a new password if yours does not work: ${url}/account/`,
          "If it was not, you can ignore this message.",
        ),
    },
    emailVerification: {
      sendOnSignUp: true,
      sendOnSignIn: true,
      autoSignInAfterVerification: true,
      expiresIn: 60 * MINUTES,
      sendVerificationEmail: async ({ user, url: link, token }) => {
        if ((await readLink(token))?.updateTo) {
          return send(
            user.email,
            "Confirm your new email address",
            "Open this link within an hour to use this address for your Diagram Desk account. It only works in a browser where you are signed in:",
            link,
            "If you did not ask for this, ignore this message.",
          );
        }
        return send(
          user.email,
          "Confirm your email address",
          "Open this link within an hour to finish creating your Diagram Desk account:",
          link,
          "If you did not ask for this, ignore this message.",
        );
      },
    },
    // Tokens only come from the connector's own sign-in. Apps cannot be registered by hand.
    disabledPaths: [
      "/token",
      "/oauth2/create-client",
      "/oauth2/update-client",
      "/oauth2/delete-client",
      "/oauth2/client/rotate-secret",
      "/oauth2/update-consent",
      "/oauth2/delete-consent",
      // Not used here, so a borrowed session should not reach them either.
      "/link-social",
      "/unlink-account",
      "/list-accounts",
      "/account-info",
      "/get-access-token",
      "/refresh-token",
      "/update-user",
      "/list-sessions",
      "/revoke-session",
      "/revoke-sessions",
    ],
    plugins: [
      jwt({ disableSettingJwtHeader: true }),
      mcp({
        loginPage: "/account/",
        consentPage: "/allow/",
        resource,
        scopes: [SCOPE, "offline_access"],
        grantTypes: ["authorization_code", "refresh_token"],
      }),
      cimd({
        fetchClientMetadataResource: given.fetchAppDetails ?? fetchClientMetadataResource,
        metadataProfile: "mcp-2026-07-28",
      }),
    ],
    socialProviders: github ? { github } : {},
    account: {
      updateAccountOnSignIn: false,
      encryptOAuthTokens: true,
    },
    // The library keeps more than this site uses. What is never stored cannot leak.
    databaseHooks: {
      user: { create: { before: async (user) => ({ data: { ...user, name: "", image: null } }) } },
      session: {
        create: {
          before: async (session, context) => {
            if (isBlocked(session.userId)) {
              // Coming back from GitHub or a mail link, people need a page and not an error in code.
              if (context?.request?.method === "GET") throw context.redirect(`${url}/account/?error=blocked`);
              throw new APIError("FORBIDDEN", { code: "BLOCKED", message: BLOCKED });
            }
            return { data: { ...session, ipAddress: null, userAgent: null } };
          },
        },
      },
      account: {
        create: {
          before: async (account) => ({ data: { ...account, accessToken: null, refreshToken: null, idToken: null, scope: null } }),
        },
      },
    },
    hooks: {
      // The rule under "user" also covers this, but there the refusal looks like a
      // success, and people would wait for a message that never comes.
      before: createAuthMiddleware(async (context) => {
        const link = context.path === "/verify-email" ? await readLink(context.query?.token) : null;
        if (link?.updateTo) {
          // Only for whoever is signed in to the account. Otherwise a stranger could give
          // their own account the address of someone who just opens a link in a mail.
          const session = await getSessionFromCtx(context);
          if (!session || session.user.id !== link.userId) throw context.redirect(`${url}/account/?error=change_elsewhere`);
          if (session.user.email === link.email && userAt(link.updateTo)) throw context.redirect(`${url}/account/?error=address_taken`);
          // A link to choose a new password may still wait in the old mailbox.
          db.prepare(`DELETE FROM "verification" WHERE "identifier" LIKE 'reset-password:%' AND "value" = ?`).run(session.user.id);
        } else if (link?.email) {
          const account = userAt(link.email);
          if (account && !account.confirmed) {
            const [given, right] = [context.getCookie(SIGNED_UP_HERE) ?? "", signedUp(String(account.id))].map((text) => Buffer.from(text));
            if (given!.length !== right!.length || !timingSafeEqual(given!, right!)) throw context.redirect(`${url}/account/?error=other_browser`);
          }
        }
        const moving = context.path === "/change-email";
        const session = moving || context.path === "/delete-user" ? await getSessionFromCtx(context) : null;
        if (moving && session && admins.includes(session.user.email.toLowerCase())) {
          // Whoever gets the old mailbox later could otherwise become an admin with it.
          throw new APIError("FORBIDDEN", { code: "ADMIN_ADDRESS", message: "This address opens the admin page. First take it out of ADMIN_EMAILS in the server's settings." });
        }
        const email: unknown = context.path === "/sign-up/email" ? context.body?.email : moving ? context.body?.newEmail : undefined;
        if (typeof email === "string" && isThrowaway(email, blockedDomains)) {
          throw new APIError("FORBIDDEN", { code: "THROWAWAY_EMAIL", message: THROWAWAY });
        }
        // Someone at an open laptop has a session, but not the password.
        const hash = session && passwordOf(session.user.id);
        if (hash) {
          const password: unknown = context.body?.password;
          if (typeof password !== "string" || !password || password.length > LONGEST_PASSWORD) throw wrongPassword();
          // For deleting, the library checks it.
          if (moving && !(await context.context.password.verify({ hash, password }))) throw wrongPassword();
        } else if (moving && session && Date.now() - session.session.createdAt.getTime() > FRESH * 1000) {
          throw new APIError("FORBIDDEN", { code: "SESSION_NOT_FRESH", message: "Sign out and in again first." });
        }
        const chosen: unknown = context.body?.[NEW_PASSWORD[context.path] ?? ""];
        if (isLeaked && typeof chosen === "string" && chosen.length >= SHORTEST_PASSWORD && chosen.length <= LONGEST_PASSWORD && (await isLeaked(chosen))) {
          throw new APIError("BAD_REQUEST", { code: "LEAKED_PASSWORD", message: LEAKED });
        }
        // Refused before the password is looked at, and also for addresses without an account.
        const guessed: unknown = limited && context.path === "/sign-in/email" ? context.body?.email : undefined;
        if (typeof guessed === "string") {
          const mark = context.getCookie(KNOWN_BROWSER);
          if (!guesses.start(guessed, mark)) {
            throw new APIError("TOO_MANY_REQUESTS", { code: "TOO_MANY_GUESSES", message: "Too many wrong passwords for this account." });
          }
          const store = visit.getStore();
          if (store) store.knownBrowser = guesses.knows(guessed, mark);
        }
      }),
      after: createAuthMiddleware(async (context) => {
        const { returned, newSession, session } = context.context;
        if (session && !(returned instanceof APIError)) {
          const [{ email }, here] = [session.user, `${url}/account/`];
          if (context.path === "/change-password") {
            inBackground(
              send(
                email,
                "Your password was changed",
                "The password of your Diagram Desk account was just changed.",
                `If that was not you, choose a new one now. Open this page, then "Forgot your password?": ${here}`,
              ),
            );
          }
          if (context.path === "/change-email") {
            const to = String(context.body.newEmail).toLowerCase();
            inBackground(
              send(
                email,
                "Your email address is about to change",
                `Someone who is signed in to your Diagram Desk account wants to use ${to} instead of this address. It changes when they open the link we sent there.`,
                `If that was not you, choose a new password now. That signs out everyone else and stops the change. Open this page, then "Forgot your password?": ${here}`,
                `If you cannot get in any more, this page says who to ask: ${url}/privacy/`,
              ),
            );
            // The person who asked is not told, because that would show who has an account.
            if (userAt(to)) {
              inBackground(
                send(
                  to,
                  "You already have an account",
                  "Someone wants to use this address for another Diagram Desk account, but it already has one.",
                  `If that was you, sign in to this account instead, or delete it first and then try again: ${here}`,
                  "If it was not, you can ignore this message.",
                ),
              );
            }
          }
        }
        const wrong = returned instanceof APIError && returned.status === "UNAUTHORIZED";
        const guessed: unknown = limited && context.path === "/sign-in/email" ? context.body?.email : undefined;
        if (typeof guessed === "string" && !wrong) guesses.takeBack(guessed, context.getCookie(KNOWN_BROWSER));
        let unconfirmed: unknown;
        // For an address that already has an account the library makes up an id, so this cookie gives nothing away.
        if (context.path === "/sign-up/email") unconfirmed = (returned as { user?: { id?: string } } | undefined)?.user?.id;
        // Only said after the password was right.
        else if (context.path === "/sign-in/email" && returned instanceof APIError && returned.body?.code === "EMAIL_NOT_VERIFIED") {
          unconfirmed = userAt(String(context.body?.email))?.id;
        }
        if (typeof unconfirmed === "string") {
          context.setCookie(SIGNED_UP_HERE, signedUp(unconfirmed), {
            path: "/api/auth",
            httpOnly: true,
            sameSite: "lax",
            secure: url.startsWith("https://"),
            maxAge: UNCONFIRMED_DAYS * 24 * 60 * MINUTES,
          });
        }
        const owner = newSession?.user.email ?? (context.request && resets.get(context.request));
        if (owner) {
          context.setCookie(KNOWN_BROWSER, guesses.mark(owner), {
            path: "/api/auth",
            httpOnly: true,
            sameSite: "lax",
            secure: url.startsWith("https://"),
            maxAge: KNOWN_DAYS * 24 * 60 * MINUTES,
          });
        }
      }),
    },
    user: {
      validateUserInfo: ({ user, source }) => {
        // An address GitHub has not confirmed may belong to someone else.
        if (source.method === "oauth" && !user.emailVerified) {
          return { error: "unconfirmed_email", errorDescription: "Confirm your email address on GitHub first." };
        }
        if (!user.email || isThrowaway(user.email, blockedDomains)) {
          return {
            error: "throwaway_email",
            errorDescription: THROWAWAY,
          };
        }
      },
      deleteUser: { enabled: true, afterDelete: async (user) => onUserDeleted(user.id) },
      changeEmail: { enabled: true },
    },
    session: { expiresIn: 30 * 24 * 60 * MINUTES, updateAge: 24 * 60 * MINUTES, freshAge: FRESH },
    rateLimit: {
      enabled: limited,
      storage: "memory",
      window: 60,
      max: 100,
      customRules: {
        "/get-session": false,
        "/sign-in/email": { window: 5 * MINUTES, max: 10 },
        // These check a password too. They need a session, but it may be a borrowed one.
        "/verify-password": { window: 5 * MINUTES, max: 10 },
        "/change-password": { window: 5 * MINUTES, max: 10 },
        "/delete-user": { window: 5 * MINUTES, max: 10 },
        // These send mail, so they are kept scarce.
        "/sign-up/email": { window: 10 * MINUTES, max: 5 },
        "/send-verification-email": { window: 10 * MINUTES, max: 5 },
        "/request-password-reset": { window: 10 * MINUTES, max: 5 },
        "/change-email": { window: 10 * MINUTES, max: 5 },
        // This may ask another service about the new password.
        "/reset-password": { window: 10 * MINUTES, max: 10 },
      },
    },
    advanced: {
      // The library turns these off by itself in tests. Keep them on everywhere.
      disableOriginCheck: false,
      disableCSRFCheck: false,
      backgroundTasks: { handler: inBackground },
      ipAddress: { ipAddressHeaders: [ADDRESS_HEADER] },
      cookiePrefix: "diagramdesk",
    },
  } satisfies BetterAuthOptions;

  await (await getMigrations(options)).runMigrations();
  const auth = betterAuth(options);
  const codes = new AdminCodes(db, secret);
  const consentTo = db.prepare(`SELECT "createdAt" FROM "oauthConsent" WHERE "userId" = ? AND "clientId" = ?`);
  const { origin, pathname } = new URL(resource);
  const describedAt = `${origin}/.well-known/oauth-protected-resource${pathname}`;
  return {
    /** Lets a connected app through to the handler, and tells any other caller how to sign in. */
    forConnectedApps: (handler: (request: Request, caller: ConnectedCaller) => Promise<Response>) =>
      requireMcpAuth(
        auth,
        async (request, { sub, azp, iat }) => {
          const [user, client] = [String(sub), String(azp)];
          // A token lasts an hour, but taking the permission away has to work at once.
          const allowed = !isBlocked(user) && consentTo.get(user, client);
          if (!allowed || (iat ?? 0) < Math.floor(Date.parse(String(allowed.createdAt)) / 1000)) {
            return Response.json(
              { jsonrpc: "2.0", error: { code: -32000, message: "This app is no longer connected." }, id: null },
              {
                status: 401,
                headers: { "WWW-Authenticate": `Bearer error="invalid_token", resource_metadata="${describedAt}", scope="${SCOPE}"` },
              },
            );
          }
          return handler(request, { user, client });
        },
        { resource, requiredScopes: [SCOPE] },
      ),
    connectedApps: (user: string): ConnectedApp[] =>
      db
        .prepare(
          `SELECT consent."clientId" AS id, client."name" AS name, consent."createdAt" AS since
           FROM "oauthConsent" consent JOIN "oauthClient" client ON client."clientId" = consent."clientId"
           WHERE consent."userId" = ? ORDER BY consent."createdAt" DESC`,
        )
        .all(user)
        .map((row) => ({ id: String(row.id), name: String(row.name ?? ""), since: Date.parse(String(row.since)) })),
    /** What an app calls itself. */
    appName: (client: string) => String(db.prepare(`SELECT "name" FROM "oauthClient" WHERE "clientId" = ?`).get(client)?.name ?? ""),
    disconnect,
    /** Deletes what has run out, and sign-ups nobody confirmed. */
    tidy(now = Date.now()) {
      for (const table of ["session", "verification", "oauthAccessToken", "oauthRefreshToken"]) {
        db.prepare(`DELETE FROM "${table}" WHERE "expiresAt" < ?`).run(new Date(now).toISOString());
      }
      db.prepare(`DELETE FROM "user" WHERE "emailVerified" = 0 AND "createdAt" < ?`).run(
        new Date(now - UNCONFIRMED_DAYS * 24 * 60 * MINUTES * 1000).toISOString(),
      );
    },
    async handler(request: Request): Promise<Response> {
      const wait = QUIET_PATHS.test(new URL(request.url).pathname) && sleep(QUIET_TIME);
      const response = await visit.run({ knownBrowser: false }, () => auth.handler(request));
      await wait;
      return response;
    },
    /** Waits for mail that is still being sent, but not forever. */
    finishMail: () => Promise.race([Promise.all(mailing), sleep(LAST_MAIL, undefined, { ref: false })]),
    /** The id of whoever sent this request, or null. */
    async userId(headers: Headers): Promise<string | null> {
      const user = (await auth.api.getSession({ headers }))?.user.id;
      return user && !isBlocked(user) ? user : null;
    },
    /** Null when nobody is signed in. */
    async facts(headers: Headers): Promise<AccountFacts | null> {
      const found = await auth.api.getSession({ headers });
      if (!found || isBlocked(found.user.id)) return null;
      const { id } = found.user;
      const elsewhere = db.prepare(`SELECT count(*) AS n FROM "session" WHERE "userId" = ? AND "id" != ? AND "expiresAt" > ?`);
      return {
        password: Boolean(passwordOf(id)),
        github: db.prepare(`SELECT 1 FROM "account" WHERE "userId" = ? AND "providerId" = 'github'`).get(id) !== undefined,
        elsewhere: Number(elsewhere.get(id, found.session.id, new Date().toISOString())!.n),
        mail: Boolean(sendMail),
      };
    },
    isAdmin: (email: string) => admins.includes(email.toLowerCase()),
    hasAdmins: admins.length > 0,
    codes,
    /** Tells an account's owner about something that matters for its safety. */
    tell(to: string, subject: string, ...lines: string[]) {
      if (sendMail) inBackground(send(to, subject, ...lines));
    },
    /** Which admin this request comes from. They still need to enter a code. */
    async admin(headers: Headers): Promise<{ id: string; email: string; session: string; signedInAt: number } | "nobody" | "other"> {
      const found = await auth.api.getSession({ headers });
      if (!found || isBlocked(found.user.id)) return "nobody";
      if (!found.user.emailVerified || !admins.includes(found.user.email.toLowerCase())) return "other";
      return { id: found.user.id, email: found.user.email, session: found.session.id, signedInAt: found.session.createdAt.getTime() };
    },
    ways: { email: Boolean(sendMail), github: Boolean(github) },
  };
}
export type Auth = Awaited<ReturnType<typeof createAuth>>;
