export type Email = { to: string; subject: string; text: string; html: string };
export type TextMessage = { to: string; text: string };

/** The adapters that send messages. `apps/api` supplies them. */
export type Mailer = { send(email: Email): Promise<void> };
export type SmsSender = { send(message: TextMessage): Promise<void> };

const escapeHtml = (text: string) =>
  text.replace(
    /[&<>"']/g,
    (character) =>
      ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[
        character
      ] as string,
  );

type Content = {
  to: string;
  subject: string;
  lines: string[];
  link?: { label: string; url: string };
};

/*
 * Do not put the name of the user in an email. A person can sign up with the address of a
 * different person, and can write a message or a link in the name.
 */
export function composeEmail({ to, subject, lines, link }: Content): Email {
  const text = [...lines, ...(link ? [`${link.label}: ${link.url}`] : [])].join('\n\n');
  const paragraphs = lines.map((line) => `<p>${escapeHtml(line)}</p>`).join('');
  const button = link
    ? `<p><a href="${escapeHtml(link.url)}">${escapeHtml(link.label)}</a></p>`
    : '';
  return {
    to,
    subject,
    text,
    html: `<!doctype html><html lang="en"><body>${paragraphs}${button}</body></html>`,
  };
}

export const verificationEmail = (appName: string, to: string, url: string) =>
  composeEmail({
    to,
    subject: `Verify your email address for ${appName}`,
    lines: [
      'Open the link to verify your email address. The link operates for 1 hour.',
      'If you did not make an account, ignore this email.',
    ],
    link: { label: 'Verify the email address', url },
  });

export const resetPasswordEmail = (appName: string, to: string, url: string) =>
  composeEmail({
    to,
    subject: `Set a new password for ${appName}`,
    lines: [
      'Open the link to set a new password. The link operates for 1 hour and only one time.',
      'If you did not ask for this, ignore this email. Your password does not change.',
    ],
    link: { label: 'Set a new password', url },
  });

export const existingAccountEmail = (appName: string, to: string, url: string) =>
  composeEmail({
    to,
    subject: `You already have an account for ${appName}`,
    lines: [
      'A person tried to make an account with your email address. You already have an account.',
      'If it was you, sign in or set a new password. If it was not you, ignore this email.',
    ],
    link: { label: 'Sign in', url },
  });

export const phoneCodeMessage = (appName: string, to: string, code: string): TextMessage => ({
  to,
  text: `${code} is your ${appName} code. It operates for 5 minutes. Do not give it to anyone.`,
});
