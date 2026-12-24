// Sending mail. Tests use an in-memory inbox that plays the insurer. A real adapter can only ever
// reach the one test address named in the environment.

export type Mail = { to: string; subject: string; body: string };
export type Mailer = { send: (mail: Mail) => Promise<void> };
export type TestInbox = Mailer & {
  sent: Mail[];
  // The insurer's next answer, or undefined for silence.
  read: () => string | undefined;
  push: (reply: string) => void;
};

export function testInbox(replies: string[] = []): TestInbox {
  const sent: Mail[] = [], waiting = [...replies];
  return {
    sent,
    send: async (mail) => { sent.push({ ...mail }); },
    read: () => (sent.length ? waiting.shift() : undefined),
    push: (reply) => { waiting.push(reply); },
  };
}

const ONE_ADDRESS = /^[^\s@,;<>"']+@[^\s@,;<>"']+\.[^\s@,;<>"']+$/;

// deliver does the actual sending and is given by the caller. Whatever the mail says, it only goes to
// the address in SABOOT_TEST_INBOX, and only if the caller asked for exactly that address.
export function testOnlyMailer(address: string, deliver: (mail: Mail) => Promise<void>, env: Record<string, string | undefined> = process.env): Mailer {
  return {
    send: async (mail) => {
      const allowed = env.SABOOT_TEST_INBOX?.trim().toLowerCase();
      if (!allowed || !ONE_ADDRESS.test(allowed)) throw new Error("No test inbox is set, so nothing can be sent.");
      if (address.trim().toLowerCase() !== allowed) throw new Error("Refused: this address is not the allowed test inbox.");
      if (/[\r\n]/.test(mail.subject)) throw new Error("Refused: the subject has a line break in it.");
      await deliver({ to: allowed, subject: mail.subject, body: mail.body });
    },
  };
}
