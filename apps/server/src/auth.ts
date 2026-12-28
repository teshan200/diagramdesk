import { cimd, type CimdOptions } from "@better-auth/cimd";
import { fetchClientMetadataResource } from "@better-auth/cimd/node";
import { mcp, requireMcpAuth } from "@better-auth/mcp";
import { betterAuth, type BetterAuthOptions } from "better-auth";
import { APIError, createAuthMiddleware } from "better-auth/api";
import { getMigrations } from "better-auth/db/migration";
import { jwt } from "better-auth/plugins";
import type { DatabaseSync } from "node:sqlite";
import { isThrowaway } from "./email-rules.ts";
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
const THROWAWAY = "Temporary email addresses cannot be used here. Use one you will keep.";

export async function createAuth(given: AuthOptions) {
  const { db, url, secret, sendMail, github, blockedDomains, limited, onUserDeleted } = given;
  const resource = `${url}/mcp`;

  /** Takes away everything an app was given, or everything all apps were given. */
  const disconnect = (user: string, client: string | null) => {
    for (const table of ["oauthAccessToken", "oauthRefreshToken", "oauthConsent"]) {
      db.prepare(`DELETE FROM "${table}" WHERE "userId" = ?1 AND (?2 IS NULL OR "clientId" = ?2)`).run(user, client);
    }
  };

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
      onPasswordReset: async ({ user }) => disconnect(user.id, null),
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
          `If that was you, sign in here: ${url}/account/`,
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
      session: { create: { before: async (session) => ({ data: { ...session, ipAddress: null, userAgent: null } }) } },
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
        const email: unknown = context.path === "/sign-up/email" ? context.body?.email : undefined;
        if (typeof email === "string" && isThrowaway(email, blockedDomains)) {
          throw new APIError("FORBIDDEN", { code: "THROWAWAY_EMAIL", message: THROWAWAY });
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
      ipAddress: { ipAddressHeaders: [ADDRESS_HEADER] },
      cookiePrefix: "diagramdesk",
    },
  } satisfies BetterAuthOptions;

  await (await getMigrations(options)).runMigrations();
  const auth = betterAuth(options);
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
          const allowed = consentTo.get(user, client);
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
    handler: (request: Request) => auth.handler(request),
    /** The id of whoever sent this request, or null. */
    async userId(headers: Headers): Promise<string | null> {
      return (await auth.api.getSession({ headers }))?.user.id ?? null;
    },
    ways: { email: Boolean(sendMail), github: Boolean(github) },
  };
}
export type Auth = Awaited<ReturnType<typeof createAuth>>;
