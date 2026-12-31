'use client';

import { type FormEvent, useRef, useState, useTransition } from 'react';

type Errors = Record<string, string | undefined>;

type FormOptions = {
  /** Gives a message for each incorrect field. The key is the "name" of the control. */
  validate?: (data: FormData) => Errors;
  /**
   * Returns a message for the full form, or nothing after success. To open a different page, it
   * returns a function that does this. Then the form stays locked until that page is open.
   */
  // biome-ignore lint/suspicious/noConfusingVoidType: a submit function can return nothing.
  submit: (data: FormData) => Promise<string | (() => void) | undefined | void>;
};

/** Submit state for one form: field errors, one form error, and protection against two clicks. */
export function useForm({ validate, submit }: FormOptions) {
  const [errors, setErrors] = useState<Errors>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [leaving, startLeaving] = useTransition();
  const busy = useRef(false);

  const onSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (busy.current || leaving) return;
    const form = event.currentTarget;
    const data = new FormData(form);
    const found = Object.fromEntries(
      Object.entries(validate?.(data) ?? {}).filter(([, message]) => message),
    );
    setErrors(found);
    setFormError(null);
    if (Object.keys(found).length > 0) {
      const first = [...form.elements].find(
        (element) => (element.getAttribute('name') ?? '') in found,
      );
      if (first instanceof HTMLElement) first.focus();
      return;
    }
    busy.current = true;
    setPending(true);
    try {
      const result = await submit(data);
      if (typeof result === 'function') startLeaving(result);
      else setFormError(result ?? null);
    } catch {
      setFormError('Something went wrong. Check your connection and try again.');
    } finally {
      busy.current = false;
      setPending(false);
    }
  };

  // "post" keeps passwords out of the address if a person submits before the scripts start.
  return {
    formProps: { onSubmit, noValidate: true, method: 'post' as const },
    errors,
    formError,
    pending: pending || leaving,
  };
}

export const text = (data: FormData, name: string) => String(data.get(name) ?? '').trim();

export const emailError = (value: string) =>
  /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value) ? undefined : 'Enter a full email address.';

export const newPasswordError = (value: string) =>
  value.length < 12
    ? 'Use 12 characters or more.'
    : value.length > 128
      ? 'Use 128 characters or fewer.'
      : undefined;
