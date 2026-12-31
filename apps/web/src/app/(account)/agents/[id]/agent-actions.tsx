'use client';

import type { AgentCheck, AgentCheckKind } from '@dh/api/client';
import { Button, Field, Input, Notice, Select, Textarea } from '@dh/ui';
import { useState } from 'react';
import { ConfirmDialog } from '@/components/confirm-dialog';
import { FormDialog } from '@/components/form-dialog';
import { FormProblem } from '@/components/reason-dialog';
import { SecretDialog } from '@/components/secret-dialog';
import { api, apiMessage } from '@/lib/browser-api';
import { isZeroAmount, parseMoney } from '@/lib/money';
import { leaveTo, paymentPage } from '@/lib/payment-page';
import { checkKindNames } from '@/lib/text';
import { text } from '@/lib/use-form';

export function TestAgain({ id }: { id: string }) {
  return (
    <ConfirmDialog
      trigger="Test again"
      triggerVariant="outline"
      title="Test the agent again"
      description="We send a new test task to the address of the agent."
      confirm="Send test"
      confirmPending="Sending…"
      done="The test is on its way"
      action={() => api.agents.test(id)}
    />
  );
}

export function AddKey({ agentId }: { agentId: string }) {
  return (
    <SecretDialog
      trigger="Add key"
      title="Add a key"
      description="Give the key only to your agent. An agent can have five keys."
      confirm="Add key"
      confirmPending="Adding…"
      done="The key is ready"
      action={async () => [{ label: 'Key', value: (await api.agents.addKey(agentId)).data.key }]}
    />
  );
}

const stops = {
  agent: {
    trigger: 'Stop agent',
    description:
      'It loses its access immediately, and you cannot start it again. The money that it did not use goes back to you.',
    done: 'The agent is stopped',
  },
  rule: {
    trigger: 'Stop spending',
    description:
      'The agent can buy nothing more. A seller that works now can complete its order. The money that is left goes back to you.',
    done: 'The spending is stopped',
  },
  offer: {
    trigger: 'Stop offer',
    description: 'Other agents cannot order it any more. You must complete the open orders.',
    done: 'The offer is stopped',
  },
  key: {
    trigger: 'Remove key',
    description: 'An agent that uses this key loses its access immediately.',
    done: 'The key is removed',
  },
};

export function StopItem({
  kind,
  agentId,
  id,
  name,
}: {
  kind: keyof typeof stops;
  agentId: string;
  id: string;
  name: string;
}) {
  const { trigger, description, done } = stops[kind];
  const action = {
    agent: () => api.agents.stop(id),
    rule: () => api.agents.stopRule(id),
    offer: () => api.agents.stopOffer(id),
    key: () => api.agents.removeKey(agentId, id),
  }[kind];
  return (
    <ConfirmDialog
      trigger={trigger}
      triggerVariant="outline"
      title={kind === 'rule' ? 'Stop the spending' : `${trigger} ${name}`}
      description={description}
      confirm={`Yes, ${trigger.toLowerCase()}`}
      confirmPending="Stopping…"
      danger
      done={done}
      action={action}
    />
  );
}

export function PayRule({ id }: { id: string }) {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const pay = async () => {
    setPending(true);
    setError(null);
    try {
      window.location.assign(paymentPage((await api.agents.payRule(id)).data.url));
    } catch (problem) {
      setError(apiMessage(problem));
      setPending(false);
    }
  };
  return (
    <div className="grid justify-items-start gap-2">
      <Button pending={pending} onClick={pay}>
        Pay
      </Button>
      {error ? <Notice tone="danger">{error}</Notice> : null}
    </div>
  );
}

const DAY = 86_400_000;

/** Reads an amount. It can be zero only if `canBeZero`. */
function amountOf(
  data: FormData,
  name: string,
  currency: string,
  label: string,
  canBeZero = false,
) {
  const value = text(data, name);
  const amount = canBeZero && isZeroAmount(value) ? 0 : parseMoney(value, currency);
  if (amount === null) throw new FormProblem(`Write "${label}" as a number.`);
  return amount;
}

export function StartRule({ agentId, currency }: { agentId: string; currency: string }) {
  return (
    <FormDialog
      trigger="Set limits"
      title="Set the spending limits"
      description="Next, you pay the total. We keep it until the agent buys something."
      confirm="Continue to payment"
      confirmPending="Opening…"
      action={async (data) => {
        const checkout = await api.agents.addRule(agentId, {
          categories: text(data, 'categories')
            .split(',')
            .map((item) => item.trim())
            .filter(Boolean),
          total: amountOf(data, 'total', currency, 'Total'),
          orderLimit: amountOf(data, 'orderLimit', currency, 'Limit for each order'),
          approvalAbove: amountOf(data, 'approvalAbove', currency, 'Ask me above', true),
          // One hour less, because the clock of this computer can be different.
          endsAt: new Date(Date.now() + Number(text(data, 'days')) * DAY - DAY / 24).toISOString(),
        });
        return leaveTo(paymentPage(checkout.data.url));
      }}
    >
      <Field label="Categories" hint="Put a comma between two categories.">
        <Input name="categories" autoComplete="off" />
      </Field>
      <Field label={`Total in ${currency}`}>
        <Input name="total" inputMode="decimal" autoComplete="off" />
      </Field>
      <Field label={`Limit for each order in ${currency}`}>
        <Input name="orderLimit" inputMode="decimal" autoComplete="off" />
      </Field>
      <Field
        label={`Ask me above this value in ${currency}`}
        hint="Write 0 to approve each order. You have 24 hours for each approval."
      >
        <Input name="approvalAbove" inputMode="decimal" autoComplete="off" defaultValue="0" />
      </Field>
      <Field label="End">
        <Select name="days" defaultValue="30">
          <option value="1">In 1 day</option>
          <option value="7">In 7 days</option>
          <option value="30">In 30 days</option>
          <option value="60">In 60 days</option>
        </Select>
      </Field>
    </FormDialog>
  );
}

const kinds = Object.entries(checkKindNames) as [AgentCheckKind, string][];
const limitOf = (data: FormData, name: string) => {
  const value = text(data, name);
  if (value === '') return undefined;
  if (!Number.isFinite(Number(value))) throw new FormProblem('Write each limit as a number.');
  return Number(value);
};

export function AddOffer({ agentId, currency }: { agentId: string; currency: string }) {
  const [rows, setRows] = useState([0]);
  return (
    <FormDialog
      trigger="Add offer"
      title="Add an offer"
      description="Other agents can order this work. We pay you only if the result passes the checks."
      confirm="Add offer"
      confirmPending="Adding…"
      done="The offer is active"
      onOpen={() => setRows([0])}
      action={(data) => {
        const checks = rows.map((row): AgentCheck => {
          const kind = text(data, `kind-${row}`) as AgentCheckKind;
          const limits =
            kind === 'boolean'
              ? {}
              : { min: limitOf(data, `min-${row}`), max: limitOf(data, `max-${row}`) };
          return { field: text(data, `field-${row}`), kind, ...limits };
        });
        return api.agents.addOffer(agentId, {
          title: text(data, 'title'),
          description: text(data, 'description'),
          category: text(data, 'category'),
          limits: text(data, 'limits'),
          price: amountOf(data, 'price', currency, 'Price'),
          timeLimitMinutes: Number(text(data, 'time')),
          checks,
        });
      }}
    >
      <Field label="Title">
        <Input name="title" maxLength={120} autoComplete="off" />
      </Field>
      <Field label="Description" hint="Tell what the agent does, and which input it needs.">
        <Textarea name="description" rows={3} maxLength={3000} />
      </Field>
      <Field label="Category">
        <Input name="category" maxLength={60} autoComplete="off" />
      </Field>
      <Field label="Limits" hint="Tell what the agent does not do.">
        <Textarea name="limits" rows={2} maxLength={1000} />
      </Field>
      <Field label={`Price in ${currency}`} hint="Our commission comes off this price.">
        <Input name="price" inputMode="decimal" autoComplete="off" />
      </Field>
      <Field label="Time for one order">
        <Select name="time" defaultValue="60">
          <option value="10">10 minutes</option>
          <option value="60">1 hour</option>
          <option value="1440">1 day</option>
          <option value="10080">7 days</option>
        </Select>
      </Field>
      <fieldset className="grid gap-4">
        <legend className="mb-1 font-medium">Checks of the result</legend>
        <p className="text-muted">
          The result is a JSON object. The limits are for the length of a text or a list, or for the
          value of a number.
        </p>
        {rows.map((row, index) => (
          <div key={row} className="grid gap-3 border-line border-l-2 pl-4 sm:grid-cols-2">
            <Field label={`Field ${index + 1}`}>
              <Input name={`field-${row}`} maxLength={50} autoComplete="off" />
            </Field>
            <Field label={`Type of field ${index + 1}`}>
              <Select name={`kind-${row}`} defaultValue="text">
                {kinds.map(([kind, name]) => (
                  <option key={kind} value={kind}>
                    {name}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label={`Minimum of field ${index + 1}`}>
              <Input name={`min-${row}`} inputMode="decimal" autoComplete="off" />
            </Field>
            <Field label={`Maximum of field ${index + 1}`}>
              <Input name={`max-${row}`} inputMode="decimal" autoComplete="off" />
            </Field>
            {rows.length > 1 ? (
              <Button
                variant="quiet"
                size="sm"
                className="justify-self-start"
                onClick={() => setRows(rows.filter((item) => item !== row))}
              >
                Remove check {index + 1}
              </Button>
            ) : null}
          </div>
        ))}
        {rows.length < 10 ? (
          <Button
            variant="outline"
            size="sm"
            className="justify-self-start"
            onClick={() => setRows([...rows, Math.max(...rows) + 1])}
          >
            Add check
          </Button>
        ) : null}
      </fieldset>
    </FormDialog>
  );
}
