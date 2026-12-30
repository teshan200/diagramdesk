import { cimd, type CimdOptions } from "@better-auth/cimd";
import { fetchClientMetadataResource } from "@better-auth/cimd/node";
import { mcp, requireMcpAuth } from "@better-auth/mcp";
import { betterAuth, type BetterAuthOptions } from "better-auth";
import { APIError, createAuthMiddleware } from "better-auth/api";
import { hashPassword, verifyPassword } from "better-auth/crypto";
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

/** The one thing a connected app can be allowed: reading and changing diagrams. */
const SCOPE = "diagrams";
const MINUTES = 60;
/** Sign-ups that were never confirmed are deleted after this. */
const UNCONFIRMED_DAYS = 7;
const BLOCKED = "This account is blocked.";
const THROWAWAY = "Temporary email addresses cannot be used here. Use one you will keep.";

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
const QUIET_PATHS = /\/(?:request-password-reset|sign-up\/email)$/;
const QUIET_TIME = 250;
/** How long a stopping server waits for mail that is still being sent. */
const LAST_MAIL = 10_000;

export async function createAuth(given: AuthOptions) {
  const { db, url, secret, sendMail, github, blockedDomains, limited, onUserDeleted, isBlocked, admins = [] } = given;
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
      minPasswordLength: 10,
      maxPasswordLength: 128,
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
      sendVerificationEmail: ({ user, url: link }) =>
        send(
          user.email,
          "Confirm your email address",
          "Open this link within an hour to finish creating your Diagram Desk account:",
          link,
          "If you did not ask for this, ignore this message.",
        ),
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
        if (context.path === "/verify-email") {
          const [, claims = ""] = String(context.query?.token).split(".");
          let email: unknown;
          try {
            email = JSON.parse(Buffer.from(claims, "base64url").toString()).email;
          } catch {}
          // Whether the link is genuine is checked after this.
          const account = typeof email === "string" ? userAt(email) : undefined;
          if (account && !account.confirmed) {
            const [given, right] = [context.getCookie(SIGNED_UP_HERE) ?? "", signedUp(String(account.id))].map((text) => Buffer.from(text));
            if (given!.length !== right!.length || !timingSafeEqual(given!, right!)) throw context.redirect(`${url}/account/?error=other_browser`);
          }
        }
        const email: unknown = context.path === "/sign-up/email" ? context.body?.email : undefined;
        if (typeof email === "string" && isThrowaway(email, blockedDomains)) {
          throw new APIError("FORBIDDEN", { code: "THROWAWAY_EMAIL", message: THROWAWAY });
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
        const { returned, newSession } = context.context;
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
    },
    session: { expiresIn: 30 * 24 * 60 * MINUTES, updateAge: 24 * 60 * MINUTES },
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
