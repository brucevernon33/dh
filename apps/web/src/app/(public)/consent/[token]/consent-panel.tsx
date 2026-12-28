'use client';

import type { ConsentDecision, ConsentView, OpportunityConsentView } from '@dh/api/client';
import { Button, Field, Input, Notice } from '@dh/ui';
import { useState } from 'react';
import { api, apiMessage } from '@/lib/browser-api';
import { text, useForm } from '@/lib/use-form';

const choices: Record<ConsentDecision, { label: string; confirm: string }> = {
  give: { label: 'I agree', confirm: 'Give consent' },
  refuse: { label: 'I do not agree', confirm: 'Refuse' },
  remove: { label: 'Remove my consent', confirm: 'Remove consent' },
};

type View = ConsentView | OpportunityConsentView;

function stateText(view: View): { tone: 'ok' | 'neutral'; title: string; text: string } {
  if (!('need' in view)) {
    return view.status === 'public'
      ? {
          tone: 'ok',
          title: 'You gave your consent',
          text: 'Requesters can read the text. They do not see your name or your contact data.',
        }
      : {
          tone: 'neutral',
          title: 'This text is not public',
          text: 'We deleted your name and your email address from it.',
        };
  }
  if (view.consentRemoved) {
    return {
      tone: 'neutral',
      title: 'You removed your consent',
      text: 'The requester cannot see your data on this platform.',
    };
  }
  switch (view.status) {
    case 'consented':
      return {
        tone: 'ok',
        title: 'You gave your consent',
        text: 'The requester sees your data only if they accept the referral.',
      };
    case 'accepted':
    case 'in_progress':
    case 'successful':
      return {
        tone: 'ok',
        title: 'The requester accepted the referral',
        text: 'They can see your data and contact you.',
      };
    case 'expired':
      return { tone: 'neutral', title: 'This referral is too old', text: 'Nobody gets your data.' };
    default:
      return { tone: 'neutral', title: 'This referral is closed', text: 'Nobody gets your data.' };
  }
}

/** The person selects an answer, gets a code by email, and confirms the answer with the code. */
export function ConsentPanel({
  token,
  initial,
  lastDay,
}: {
  token: string;
  initial: View;
  lastDay: string;
}) {
  const [view, setView] = useState<View>(initial);
  const consent = 'need' in initial ? api.consent : api.opportunityConsent;
  const [decision, setDecision] = useState<ConsentDecision | null>(null);
  const [sending, setSending] = useState<ConsentDecision | null>(null);
  const [error, setError] = useState<string | null>(null);

  const sendCode = async (next: ConsentDecision) => {
    if (sending) return;
    setSending(next);
    setError(null);
    try {
      await consent.requestCode(token);
      setDecision(next);
    } catch (problem) {
      setError(apiMessage(problem));
    } finally {
      setSending(null);
    }
  };
  const { formProps, errors, formError, pending } = useForm({
    validate: (data) => ({
      code: /^\d{6}$/.test(text(data, 'code')) ? undefined : 'Enter the 6 digits from the email.',
    }),
    submit: async (data) => {
      if (!decision) return;
      try {
        const result = await consent.decide(token, { code: text(data, 'code'), decision });
        setView(result.data);
        setDecision(null);
      } catch (problem) {
        return apiMessage(problem);
      }
    },
  });

  if (decision) {
    return (
      <form {...formProps} className="grid gap-5">
        {formError || error ? <Notice tone="danger">{formError ?? error}</Notice> : null}
        <p role="status">We sent a code to {view.maskedEmail}. It operates for 10 minutes.</p>
        <Field label="Code" error={errors.code}>
          <Input
            name="code"
            inputMode="numeric"
            autoComplete="one-time-code"
            maxLength={6}
            autoFocus
          />
        </Field>
        <div className="flex flex-wrap gap-2">
          <Button
            type="submit"
            variant={decision === 'remove' ? 'danger' : 'primary'}
            pending={pending}
          >
            {pending ? 'Sending…' : choices[decision].confirm}
          </Button>
          <Button
            variant="quiet"
            pending={sending !== null}
            onClick={() => void sendCode(decision)}
          >
            Send a new code
          </Button>
          <Button variant="quiet" onClick={() => setDecision(null)}>
            Back
          </Button>
        </div>
      </form>
    );
  }

  const isNew = view.actions.includes('give');
  const state = stateText(view);
  return (
    <div className="grid gap-5">
      {error ? <Notice tone="danger">{error}</Notice> : null}
      {isNew ? (
        <p>
          {'need' in view ? (
            <>
              If you agree, the requester can see your{' '}
              {view.sharesPhone ? 'name, email address and phone number' : 'name and email address'}{' '}
              after they accept the referral. You pay nothing, and you can remove your consent
              later. Answer before {lastDay}.
            </>
          ) : (
            <>
              If you agree, requesters can read this text. They do not see your name or your contact
              data. For each need, we ask you again before a requester gets your data. You pay
              nothing, and you can remove your consent later.
            </>
          )}
        </p>
      ) : (
        <Notice tone={state.tone} title={state.title}>
          {state.text}
        </Notice>
      )}
      <div className="flex flex-wrap gap-2">
        {view.actions.map((action) => (
          <Button
            key={action}
            variant={action === 'give' ? 'primary' : 'outline'}
            pending={sending === action}
            onClick={() => void sendCode(action)}
          >
            {choices[action].label}
          </Button>
        ))}
      </div>
    </div>
  );
}
