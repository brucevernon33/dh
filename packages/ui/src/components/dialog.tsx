'use client';

import { X } from 'lucide-react';
import { Dialog as Radix } from 'radix-ui';
import type { ComponentProps, ReactNode } from 'react';
import { cn } from '../lib/cn';

export const Dialog = Radix.Root;
export const DialogTrigger = Radix.Trigger;
export const DialogClose = Radix.Close;

type DialogContentProps = Omit<ComponentProps<typeof Radix.Content>, 'title'> & {
  title: ReactNode;
  description?: ReactNode;
};

/** Focus goes into the dialog, stays there, and goes back to the trigger on close. */
export function DialogContent({
  title,
  description,
  className,
  children,
  ...props
}: DialogContentProps) {
  return (
    <Radix.Portal>
      <Radix.Overlay className="dialog-backdrop fixed inset-0 z-50 grid place-items-end overflow-y-auto bg-backdrop p-3 sm:place-items-center sm:p-6">
        <Radix.Content
          className={cn(
            'dialog-panel relative w-full max-w-lg rounded-card border border-edge bg-surface p-6 text-ink shadow-float sm:p-8',
            className,
          )}
          {...(description ? {} : { 'aria-describedby': undefined })}
          {...props}
        >
          <Radix.Title className="pr-11 text-[1.75rem] leading-tight">{title}</Radix.Title>
          {description ? (
            <Radix.Description className="mt-2 text-muted">{description}</Radix.Description>
          ) : null}
          <div className="mt-5">{children}</div>
          <Radix.Close
            aria-label="Close"
            className="absolute top-4 right-4 grid size-11 place-items-center rounded-full hover:bg-line"
          >
            <X aria-hidden="true" size={20} strokeWidth={1.6} />
          </Radix.Close>
        </Radix.Content>
      </Radix.Overlay>
    </Radix.Portal>
  );
}
