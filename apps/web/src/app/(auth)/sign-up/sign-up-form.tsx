'use client';

import type { Country } from '@dh/api/client';
import { Button, Checkbox, Field, Input, Notice, Select } from '@dh/ui';
import Link from 'next/link';
import { useState } from 'react';
import { PasswordInput } from '@/components/password-input';
import { ResendVerification } from '@/components/resend-verification';
import { authClient, authMessage } from '@/lib/auth-client';
import { emailError, newPasswordError, text, useForm } from '@/lib/use-form';

export function SignUpForm({ countries }: { countries: Country[] }) {
  const [sentTo, setSentTo] = useState<string | null>(null);
  const [canAsk, setCanAsk] = useState(false);
  const { formProps, errors, formError, pending } = useForm({
    validate: (data) => ({
      name: text(data, 'name') ? undefined : 'Enter your name.',
      email: emailError(text(data, 'email')),
      password: newPasswordError(String(data.get('password') ?? '')),
      countryCode: text(data, 'countryCode') ? undefined : 'Select your country.',
      ageConfirmed: data.get('ageConfirmed')
        ? undefined
        : 'You must be 18 years old or more to create an account.',
    }),
    submit: async (data) => {
      const email = text(data, 'email');
      const result = await authClient.signUp.email({
        name: text(data, 'name'),
        email,
        password: String(data.get('password')),
        countryCode: text(data, 'countryCode'),
        ageConfirmed: true,
        ...(data.get('manualCheck') ? { manualCheck: true } : {}),
        callbackURL: '/verify-email?verified=1',
      });
      if (result.error) {
        if (result.error.code === 'NETWORK_NOT_PERMITTED') setCanAsk(true);
        return authMessage(result.error);
      }
      setSentTo(email);
    },
  });

  if (sentTo) {
    return (
      <div>
        <Notice tone="ok" title="Check your email">
          <p className="[overflow-wrap:anywhere]">
            If {sentTo} can have a new account, a link is on its way. Open it to confirm your
            address.
          </p>
        </Notice>
        <p className="mt-5 text-muted">
          No email after a few minutes? Look in your spam folder. If you already have an account,
          sign in or set a new password.
        </p>
        <ResendVerification email={sentTo} />
        <Button asChild variant="outline" className="mt-3 w-full">
          <Link href="/sign-in">Go to sign-in</Link>
        </Button>
      </div>
    );
  }

  return (
    <>
      {formError ? (
        <Notice tone="danger" className="mb-5">
          {formError}
        </Notice>
      ) : null}
      <form {...formProps} className="grid gap-5">
        <Field label="Name" error={errors.name}>
          <Input name="name" autoComplete="name" maxLength={100} />
        </Field>
        <Field label="Email" error={errors.email}>
          <Input name="email" type="email" autoComplete="email" />
        </Field>
        <Field label="Password" hint="Use 12 characters or more." error={errors.password}>
          <PasswordInput name="password" autoComplete="new-password" />
        </Field>
        <Field
          label="Country"
          hint="Your country sets the currency and the rules for your account."
          error={errors.countryCode}
        >
          <Select name="countryCode" defaultValue="" autoComplete="country">
            <option value="" disabled>
              Select a country
            </option>
            {countries.map((country) => (
              <option key={country.code} value={country.code}>
                {country.name}
              </option>
            ))}
          </Select>
        </Field>
        <Checkbox
          name="ageConfirmed"
          label="I am 18 years old or more."
          error={errors.ageConfirmed}
        />
        {canAsk ? (
          <Checkbox
            name="manualCheck"
            label="Ask for a manual check. You can sign in after an administrator approves the account."
          />
        ) : null}
        <Button type="submit" pending={pending}>
          {pending ? 'Creating your account…' : 'Create account'}
        </Button>
      </form>
      <p className="mt-5 text-[0.9375rem] text-muted">
        Read the drafts of the{' '}
        <Link href="/terms" className="text-link">
          terms
        </Link>
        ,{' '}
        <Link href="/rules" className="text-link">
          rules
        </Link>{' '}
        and{' '}
        <Link href="/privacy" className="text-link">
          privacy policy
        </Link>
        .
      </p>
      <p className="mt-2">
        <Link href="/sign-in" className="inline-flex min-h-11 items-center text-link">
          I have an account
        </Link>
      </p>
    </>
  );
}
