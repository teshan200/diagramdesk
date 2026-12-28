import { isDisposableEmail } from "disposable-email-domains-js";
import MailChecker from "mailchecker";

/** True for throwaway mailboxes. New ones appear daily, so `extra` takes more domains. */
export function isThrowaway(email: string, extra: readonly string[] = []): boolean {
  const domain = email.toLowerCase().split("@").at(-1) ?? "";
  return (
    isDisposableEmail(email.toLowerCase()) ||
    !MailChecker.isValid(email.toLowerCase()) ||
    extra.some((blocked) => domain === blocked || domain.endsWith(`.${blocked}`))
  );
}
