'use client';

import {
  type Country,
  type DraftProposal,
  NEED_TYPES,
  type Need,
  type NeedInput,
  type NeedType,
  type Organisation,
  type Place,
  REWARD_TYPES,
  type RewardType,
} from '@dh/api/client';
import { Button, Checkbox, Field, Input, Notice, Select, Textarea, useToast } from '@dh/ui';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { api, apiMessage } from '@/lib/browser-api';
import { feeInput, parseMoney } from '@/lib/money';
import { needTypeNames, rewardTypeNames } from '@/lib/text';
import { text, useForm } from '@/lib/use-form';

const DAY = 86_400_000;
const OTHER_CITY = 'other';
const dateIn = (days: number) => new Date(Date.now() + days * DAY).toISOString().slice(0, 10);

const between = (value: string, min: number, max: number) =>
  value.length < min || value.length > max ? `Use ${min} to ${max} characters.` : undefined;

export function NeedForm({
  need,
  proposal,
  countries,
  places,
  countryCode,
  organisations,
}: {
  need?: Need;
  /** A draft of the assistant. The person can change each value. */
  proposal?: DraftProposal | undefined;
  countries: Country[];
  places: Place[];
  countryCode: string;
  organisations: Pick<Organisation, 'id' | 'name'>[];
}) {
  const router = useRouter();
  const toast = useToast();
  const [country, setCountry] = useState(
    need?.countryCode ?? (countries.some((item) => item.code === countryCode) ? countryCode : ''),
  );
  const [place, setPlace] = useState(need?.placeId ?? (need?.city ? OTHER_CITY : ''));
  const first = need ?? proposal;
  const [rewardType, setRewardType] = useState<RewardType>(need?.rewardType ?? 'success');
  const currency = countries.find((item) => item.code === country)?.currency;
  const fee = (data: FormData, name: string) =>
    currency ? parseMoney(text(data, name), currency) : null;
  const hasAccepted = rewardType !== 'success';
  const hasSuccess = rewardType !== 'accepted';
  const cancel = need ? `/needs/${need.id}` : '/needs';

  const { formProps, errors, formError, pending } = useForm({
    validate: (data) => {
      const amount = `Enter an amount in ${currency ?? 'the currency of the country'}.`;
      const days = Number(text(data, 'protectionDays'));
      return {
        title: between(text(data, 'title'), 5, 120),
        description: between(text(data, 'description'), 10, 5000),
        category: between(text(data, 'category'), 2, 60),
        countryCode: country ? undefined : 'Select a country.',
        acceptedFee: hasAccepted && fee(data, 'acceptedFee') === null ? amount : undefined,
        successFee: hasSuccess && fee(data, 'successFee') === null ? amount : undefined,
        successConditions: between(text(data, 'successConditions'), 5, 2000),
        endsAt: text(data, 'endsAt') ? undefined : 'Select the last day.',
        protectionDays:
          Number.isInteger(days) && days >= 30 && days <= 730 ? undefined : 'Use 30 to 730 days.',
      };
    },
    submit: async (data) => {
      const input: NeedInput = {
        organisationId: need ? need.organisationId : text(data, 'organisationId') || null,
        type: text(data, 'type') as NeedType,
        title: text(data, 'title'),
        description: text(data, 'description'),
        category: text(data, 'category'),
        countryCode: country,
        placeId: place && place !== OTHER_CITY ? place : null,
        city: place === OTHER_CITY ? text(data, 'city') || null : null,
        locality: text(data, 'locality') || null,
        remote: data.has('remote'),
        rewardType,
        acceptedFee: hasAccepted ? fee(data, 'acceptedFee') : null,
        successFee: hasSuccess ? fee(data, 'successFee') : null,
        successConditions: text(data, 'successConditions'),
        protectionDays: Number(text(data, 'protectionDays')),
        // The need is open until the end of this day in UTC.
        endsAt: `${text(data, 'endsAt')}T23:59:59.000Z`,
      };
      try {
        const saved = need ? await api.needs.update(need.id, input) : await api.needs.create(input);
        toast({ title: 'Draft saved', description: saved.data.title });
        return () => {
          router.push(`/needs/${saved.data.id}`);
          router.refresh();
        };
      } catch (error) {
        return apiMessage(error);
      }
    },
  });

  return (
    <form {...formProps} className="grid gap-5">
      {formError ? <Notice tone="danger">{formError}</Notice> : null}
      {!need && organisations.length > 0 ? (
        <Field label="Post as" hint="A need of an organisation can need an approval.">
          <Select name="organisationId" defaultValue="">
            <option value="">Yourself</option>
            {organisations.map((organisation) => (
              <option key={organisation.id} value={organisation.id}>
                {organisation.name}
              </option>
            ))}
          </Select>
        </Field>
      ) : null}
      <Field label="Type">
        <Select name="type" defaultValue={first?.type ?? 'service'}>
          {NEED_TYPES.map((item) => (
            <option key={item} value={item}>
              {needTypeNames[item]}
            </option>
          ))}
        </Select>
      </Field>
      <Field label="Title" error={errors.title}>
        <Input name="title" defaultValue={first?.title} maxLength={120} />
      </Field>
      <Field
        label="Description"
        hint="Do not write an email address or a phone number. All members can read this text."
        error={errors.description}
      >
        <Textarea name="description" defaultValue={first?.description} maxLength={5000} rows={6} />
      </Field>
      <Field label="Category" hint="For example Software or Finance." error={errors.category}>
        <Input name="category" defaultValue={first?.category} maxLength={60} />
      </Field>
      <Field label="Country" error={errors.countryCode}>
        <Select
          name="countryCode"
          value={country}
          onChange={(event) => {
            setCountry(event.target.value);
            setPlace('');
          }}
        >
          <option value="" disabled>
            Select a country
          </option>
          {countries.map((item) => (
            <option key={item.code} value={item.code}>
              {item.name}
            </option>
          ))}
        </Select>
      </Field>
      <Field label="City (optional)">
        <Select value={place} onChange={(event) => setPlace(event.target.value)}>
          <option value="">No city</option>
          {places
            .filter((item) => item.countryCode === country)
            .map((item) => (
              <option key={item.id} value={item.id}>
                {item.city}, {item.state}
              </option>
            ))}
          <option value={OTHER_CITY}>A different city</option>
        </Select>
      </Field>
      {place === OTHER_CITY ? (
        <Field
          label="Name of the city"
          hint="A search by distance does not find a city that is not in the list."
        >
          <Input name="city" defaultValue={need?.city ?? ''} maxLength={100} />
        </Field>
      ) : null}
      <Field
        label="Locality (optional)"
        hint="The area of the city. Do not write a street address."
      >
        <Input name="locality" defaultValue={need?.locality ?? ''} maxLength={100} />
      </Field>
      <Checkbox name="remote" label="Remote is possible" defaultChecked={first?.remote ?? false} />
      <Field label="Reward">
        <Select
          name="rewardType"
          value={rewardType}
          onChange={(event) => setRewardType(event.target.value as RewardType)}
        >
          {REWARD_TYPES.map((item) => (
            <option key={item} value={item}>
              {rewardTypeNames[item]}
            </option>
          ))}
        </Select>
      </Field>
      {hasAccepted ? (
        <Field
          label={`Fee for each accepted referral${currency ? ` (${currency})` : ''}`}
          error={errors.acceptedFee}
        >
          <Input
            name="acceptedFee"
            inputMode="decimal"
            autoComplete="off"
            defaultValue={need ? feeInput(need.acceptedFee, need.currency) : ''}
          />
        </Field>
      ) : null}
      {hasSuccess ? (
        <Field
          label={`Fee after success${currency ? ` (${currency})` : ''}`}
          error={errors.successFee}
        >
          <Input
            name="successFee"
            inputMode="decimal"
            autoComplete="off"
            defaultValue={need ? feeInput(need.successFee, need.currency) : ''}
          />
        </Field>
      ) : null}
      <Field
        label="Success condition"
        hint="Write a condition that each side can examine, for example: The contract is signed."
        error={errors.successConditions}
      >
        <Textarea
          name="successConditions"
          defaultValue={first?.successConditions}
          maxLength={2000}
        />
      </Field>
      <Field label="Last day" error={errors.endsAt}>
        <Input
          name="endsAt"
          type="date"
          // The date depends on the clock. Thus, the server and the browser can give different days.
          suppressHydrationWarning
          min={dateIn(0)}
          max={dateIn(364)}
          defaultValue={need?.endsAt.slice(0, 10) ?? dateIn(30)}
        />
      </Field>
      <Field
        label="Protection period in days"
        hint="During this time, a referral stays with its first referrer."
        error={errors.protectionDays}
      >
        <Input
          name="protectionDays"
          type="number"
          min={30}
          max={730}
          defaultValue={need?.protectionDays ?? 180}
        />
      </Field>
      <div className="flex flex-wrap gap-2">
        <Button type="submit" pending={pending}>
          {pending ? 'Saving…' : 'Save draft'}
        </Button>
        <Button asChild variant="quiet">
          <Link href={cancel}>Cancel</Link>
        </Button>
      </div>
    </form>
  );
}
