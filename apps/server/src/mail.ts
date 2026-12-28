import { createTransport } from "nodemailer";

export interface Mail {
  to: string;
  subject: string;
  text: string;
  replyTo?: string;
}
export type SendMail = (mail: Mail) => Promise<void>;

/** `url` looks like smtps://user:password@mail.example.com */
export function smtp(url: string, from: string): SendMail {
  const transport = createTransport(url);
  return async (mail) => {
    await transport.sendMail({ from, ...mail });
  };
}
