'use client';

import type { Country } from '@dh/api/client';
import { Button, Field, Input, Notice, Select, useToast } from '@dh/ui';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { api, apiMessage } from '@/lib/browser-api';
import { text, useForm } from '@/lib/use-form';

export function NewOrganisationForm({
  countries,
  countryCode,
}: {
  countries: Country[];
  countryCode: string;
}) {
  const router = useRouter();
  const toast = useToast();
  const { formProps, errors, formError, pending } = useForm({
    validate: (data) => ({
      name: text(data, 'name').length < 2 ? 'Enter the legal name.' : undefined,
      countryCode: text(data, 'countryCode') ? undefined : 'Select a country.',
    }),
    submit: async (data) => {
      try {
        const created = await api.organisations.create({
          name: text(data, 'name'),
          countryCode: text(data, 'countryCode'),
          registrationNumber: text(data, 'registrationNumber') || undefined,
          taxNumber: text(data, 'taxNumber') || undefined,
        });
        toast({ title: 'Organisation added', description: created.data.name });
        return () => router.push(`/organisations/${created.data.id}`);
      } catch (error) {
        return apiMessage(error);
      }
    },
  });
  return (
    <form {...formProps} className="grid gap-5">
      {formError ? <Notice tone="danger">{formError}</Notice> : null}
      <Field label="Legal name" error={errors.name}>
        <Input name="name" autoComplete="organization" maxLength={200} />
      </Field>
      <Field label="Country" error={errors.countryCode}>
        <Select
          name="countryCode"
          defaultValue={countries.some((item) => item.code === countryCode) ? countryCode : ''}
        >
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
      <Field
        label="Registration number (optional)"
        hint="The number from your company register."
        error={errors.registrationNumber}
      >
        <Input name="registrationNumber" maxLength={50} autoComplete="off" />
      </Field>
      <Field
        label="Tax number (optional)"
        hint="For example GSTIN in India or EIN in the USA."
        error={errors.taxNumber}
      >
        <Input name="taxNumber" maxLength={50} autoComplete="off" />
      </Field>
      <div className="flex flex-wrap gap-2">
        <Button type="submit" pending={pending}>
          {pending ? 'Adding…' : 'Add organisation'}
        </Button>
        <Button asChild variant="quiet">
          <Link href="/organisations">Cancel</Link>
        </Button>
      </div>
    </form>
  );
}
