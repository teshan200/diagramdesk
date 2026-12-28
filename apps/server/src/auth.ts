import { betterAuth, type BetterAuthOptions } from "better-auth";
import { APIError, createAuthMiddleware } from "better-auth/api";
import { getMigrations } from "better-auth/db/migration";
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
}

const MINUTES = 60;
const THROWAWAY = "Temporary email addresses cannot be used here. Use one you will keep.";

export async function createAuth({ db, url, secret, sendMail, github, blockedDomains, limited, onUserDeleted }: AuthOptions) {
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
    socialProviders: github ? { github } : {},
    account: {
      // Diagram Desk only needs to know who someone is, so GitHub tokens are not kept.
      updateAccountOnSignIn: false,
      encryptOAuthTokens: true,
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
      ipAddress: { ipAddressHeaders: [ADDRESS_HEADER] }, cookiePrefix: "diagramdesk",
    },
  } satisfies BetterAuthOptions;

  await (await getMigrations(options)).runMigrations();
  const auth = betterAuth(options);
  return {
    handler: (request: Request) => auth.handler(request),
    /** The id of whoever sent this request, or null. */
    async userId(headers: Headers): Promise<string | null> {
      return (await auth.api.getSession({ headers }))?.user.id ?? null;
    },
    ways: { email: Boolean(sendMail), github: Boolean(github) },
  };
}
export type Auth = Awaited<ReturnType<typeof createAuth>>;
