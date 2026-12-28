'use client';

import { type ComponentProps, createContext, type ReactNode, useContext, useId } from 'react';
import { cn } from '../lib/cn';

type FieldState = {
  id: string;
  describedBy: string | undefined;
  invalid: boolean;
  required: boolean;
};

const FieldContext = createContext<FieldState | null>(null);

type FieldProps = {
  label: ReactNode;
  hint?: ReactNode;
  error?: string | undefined;
  required?: boolean;
  className?: string;
  /** One control: Input, Textarea or Select. */
  children: ReactNode;
};

/** Connects a label, a hint and an error to one control. */
export function Field({ label, hint, error, required = false, className, children }: FieldProps) {
  const id = useId();
  const hintId = hint ? `${id}-hint` : undefined;
  const errorId = error ? `${id}-error` : undefined;
  const describedBy = [errorId, hintId].filter(Boolean).join(' ') || undefined;

  return (
    <div className={cn('grid gap-1.5', className)}>
      <label htmlFor={id} className="font-medium">
        {label}
      </label>
      <FieldContext value={{ id, describedBy, invalid: Boolean(error), required }}>
        {children}
      </FieldContext>
      {error ? (
        <p id={errorId} className="text-[0.9375rem] text-danger">
          {error}
        </p>
      ) : null}
      {hint ? (
        <p id={hintId} className="text-[0.9375rem] text-muted">
          {hint}
        </p>
      ) : null}
    </div>
  );
}

function useControlProps(props: { id?: string | undefined; required?: boolean | undefined }) {
  const field = useContext(FieldContext);
  if (!field) return {};
  return {
    id: props.id ?? field.id,
    'aria-describedby': field.describedBy,
    'aria-invalid': field.invalid || undefined,
    required: props.required ?? field.required,
  };
}

const controlStyles =
  'min-h-12 w-full rounded-field border border-field-line bg-surface px-4 text-ink placeholder:text-muted transition-colors hover:border-ink focus-visible:outline-offset-1 aria-invalid:border-danger aria-invalid:ring-1 aria-invalid:ring-danger disabled:cursor-not-allowed disabled:opacity-60';

export function Input({ className, ...props }: ComponentProps<'input'>) {
  return <input {...props} {...useControlProps(props)} className={cn(controlStyles, className)} />;
}

export function Textarea({ className, rows = 3, ...props }: ComponentProps<'textarea'>) {
  return (
    <textarea
      rows={rows}
      {...props}
      {...useControlProps(props)}
      className={cn(controlStyles, 'py-3', className)}
    />
  );
}

/** A native select. It opens the system list on a phone and operates with a keyboard. */
export function Select({ className, children, ...props }: ComponentProps<'select'>) {
  return (
    <span className="relative block">
      <select
        {...props}
        {...useControlProps(props)}
        className={cn(controlStyles, 'appearance-none truncate pr-11', className)}
      >
        {children}
      </select>
      <svg
        aria-hidden="true"
        viewBox="0 0 12 8"
        className="pointer-events-none absolute top-1/2 right-4.5 w-3 -translate-y-1/2 fill-none stroke-current stroke-[1.6]"
      >
        <path d="m1 1.5 5 5 5-5" />
      </svg>
    </span>
  );
}

type CheckboxProps = Omit<ComponentProps<'input'>, 'type'> & {
  label: ReactNode;
  error?: string | undefined;
};

export function Checkbox({ label, error, className, ...props }: CheckboxProps) {
  const id = useId();
  const errorId = `${id}-error`;
  return (
    <div className={className}>
      <label
        htmlFor={id}
        className="flex min-h-11 cursor-pointer items-start gap-3 py-2 leading-snug"
      >
        <input
          {...props}
          id={id}
          type="checkbox"
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? errorId : undefined}
          className="mt-px size-5.5 shrink-0 cursor-pointer appearance-none rounded-[7px] border border-field-line bg-surface bg-center bg-no-repeat checked:border-action checked:bg-action checked:bg-[image:var(--check)] aria-invalid:border-danger"
        />
        <span>{label}</span>
      </label>
      {error ? (
        <p id={errorId} className="text-[0.9375rem] text-danger">
          {error}
        </p>
      ) : null}
    </div>
  );
}
