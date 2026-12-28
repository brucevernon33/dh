import { composeEmail } from '../identity/messages.ts';

/*
 * These messages contain no names, titles or reasons. A person can write a message or a link in
 * such a text, and our address would send it. The page shows the details.
 */

export const consentCodeEmail = (appName: string, to: string, code: string) =>
  composeEmail({
    to,
    subject: `Your ${appName} code`,
    lines: [
      `${code} is your code. It operates for 10 minutes.`,
      'Use it only on the page that you opened. Do not give it to anyone, also not to the person who referred you.',
    ],
  });

export const consentRequestEmail = (appName: string, to: string, url: string) =>
  composeEmail({
    to,
    subject: `A person referred you on ${appName}`,
    lines: [
      'A person thinks that you agree with an opportunity, and gave us your contact data.',
      'Open the link to see the opportunity. Nobody gets your contact data without your consent.',
      'If you do nothing, the referral ends after 14 days. You do not need an account.',
    ],
    link: { label: 'See the opportunity', url },
  });

export const opportunityConsentEmail = (appName: string, to: string, url: string) =>
  composeEmail({
    to,
    subject: `A person wants to recommend you on ${appName}`,
    lines: [
      'A person wants to tell companies about you, and gave us your contact data.',
      'Open the link to read the text. It stays hidden without your consent, and nobody gets your contact data.',
      'If you do nothing, we delete your data after 14 days. You do not need an account.',
    ],
    link: { label: 'Read the text', url },
  });

type Notice = { subject: string; line: string; path: string };

export const noticeEmail = (appName: string, baseUrl: string, to: string, notice: Notice) =>
  composeEmail({
    to,
    subject: `${notice.subject} (${appName})`,
    lines: [notice.line],
    link: { label: 'Open the page', url: new URL(notice.path, baseUrl).href },
  });
