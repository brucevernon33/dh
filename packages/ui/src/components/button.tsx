import { cva, type VariantProps } from 'class-variance-authority';
import { Slot } from 'radix-ui';
import type { ComponentProps, MouseEvent } from 'react';
import { cn } from '../lib/cn';

export const buttonStyles = cva(
  'inline-flex min-h-11 items-center justify-center gap-2 rounded-full text-center font-medium transition-[background-color,color,transform] duration-150 active:translate-y-px aria-disabled:cursor-progress aria-disabled:opacity-70 disabled:cursor-not-allowed disabled:opacity-55',
  {
    variants: {
      variant: {
        primary: 'bg-action text-action-ink hover:bg-action-hover',
        glass: 'glass text-ink hover:bg-lit hover:text-lit-ink',
        outline: 'border border-field-line bg-transparent text-ink hover:bg-sunken',
        quiet: 'text-ink hover:bg-line',
        danger: 'bg-danger text-danger-ink hover:brightness-90',
      },
      size: {
        md: 'px-6 py-2.5',
        lg: 'min-h-13 px-7 py-3 text-lg',
        sm: 'px-4 py-1.5 text-[0.9375rem]',
        icon: 'size-11 p-0',
      },
    },
    defaultVariants: { variant: 'primary', size: 'md' },
  },
);

export type ButtonProps = ComponentProps<'button'> &
  VariantProps<typeof buttonStyles> & {
    asChild?: boolean;
    /** The action is in progress. The button keeps focus but ignores a click. */
    pending?: boolean;
  };

const ignore = (event: MouseEvent<HTMLButtonElement>) => event.preventDefault();

export function Button({
  className,
  variant,
  size,
  asChild = false,
  pending = false,
  type,
  onClick,
  ...props
}: ButtonProps) {
  const styles = cn(buttonStyles({ variant, size }), className);
  if (asChild) return <Slot.Root className={styles} onClick={onClick} {...props} />;

  return (
    <button
      className={styles}
      type={type ?? 'button'}
      aria-disabled={pending || undefined}
      // Without a handler, a server component can also use this button.
      onClick={pending ? ignore : onClick}
      {...props}
    />
  );
}
