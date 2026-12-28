import { cva, type VariantProps } from 'class-variance-authority';
import type { ComponentProps, ReactNode } from 'react';
import { cn } from '../lib/cn';

const cardStyles = cva('rounded-card', {
  variants: {
    tone: {
      glass: 'glass',
      solid: 'border border-line bg-surface',
    },
    pad: { none: '', md: 'p-5 sm:p-7', lg: 'p-6 sm:p-9' },
  },
  defaultVariants: { tone: 'solid', pad: 'md' },
});

export function Card({
  className,
  tone,
  pad,
  ...props
}: ComponentProps<'div'> & VariantProps<typeof cardStyles>) {
  return <div className={cn(cardStyles({ tone, pad }), className)} {...props} />;
}

const badgeStyles = cva(
  'inline-flex items-center whitespace-nowrap rounded-full px-3 py-0.5 font-medium text-sm',
  {
    variants: {
      tone: {
        neutral: 'bg-line text-ink',
        ok: 'bg-ok-soft text-ok',
        warn: 'bg-warn-soft text-warn',
        danger: 'bg-danger-soft text-danger',
      },
    },
    defaultVariants: { tone: 'neutral' },
  },
);

export function Badge({
  className,
  tone,
  ...props
}: ComponentProps<'span'> & VariantProps<typeof badgeStyles>) {
  return <span className={cn(badgeStyles({ tone }), className)} {...props} />;
}

export function initials(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean);
  const first = words[0] ?? '';
  const last = words.length > 1 ? (words.at(-1) ?? '') : '';
  const letters = [...first].slice(0, 1).concat([...last].slice(0, 1));
  return letters.join('').toLocaleUpperCase() || '?';
}

type AvatarProps = { name: string; className?: string; src?: string | null | undefined };

/** A photo, or a glass bead with initials. The name must be near it as text, thus it is hidden. */
export function Avatar({ name, className, src }: AvatarProps) {
  if (src) {
    return (
      // biome-ignore lint/performance/noImgElement: The API serves a small copy, and this package does not use Next.js.
      <img
        src={src}
        alt=""
        width={44}
        height={44}
        className={cn('size-11 shrink-0 rounded-full object-cover', className)}
      />
    );
  }
  return (
    <span
      aria-hidden="true"
      className={cn(
        'sphere inline-grid size-11 shrink-0 place-items-center font-medium text-[#26102a] text-sm',
        className,
      )}
    >
      {initials(name)}
    </span>
  );
}

export function Skeleton({ className }: { className?: string }) {
  return <span aria-hidden="true" className={cn('skeleton block h-4 rounded-full', className)} />;
}

type StateProps = {
  title: string;
  children?: ReactNode;
  action?: ReactNode;
  className?: string;
  as?: 'h1' | 'h2' | 'h3';
};

/** Shows a hollow glass bead with loose threads. */
export function EmptyState({ title, children, action, className, as: Heading = 'h2' }: StateProps) {
  return (
    <div className={cn('grid justify-items-center gap-3 px-4 py-12 text-center', className)}>
      <svg aria-hidden="true" viewBox="0 0 220 72" className="mb-1 w-55 fill-none">
        {[-3, -2, -1, 0, 1, 2, 3].map((n) => (
          <g key={n} strokeWidth="1.2">
            <path
              d={`M4 36C44 36 46 ${36 + n * 6} 80 ${36 + n * 6}`}
              className="stroke-thread"
              opacity=".45"
            />
            <path
              d={`M140 ${36 + n * 6}C174 ${36 + n * 6} 176 36 216 36`}
              stroke={`var(--spectrum-${((n + 3) % 6) + 1})`}
              opacity=".8"
            />
          </g>
        ))}
        <circle
          cx="110"
          cy="36"
          r="30"
          className="fill-surface stroke-thread"
          strokeDasharray="3 5"
          strokeWidth="1.5"
        />
      </svg>
      <Heading className="text-2xl leading-tight">{title}</Heading>
      {children ? <div className="max-w-[46ch] text-muted">{children}</div> : null}
      {action ? <div className="mt-3">{action}</div> : null}
    </div>
  );
}

export function ErrorState({ title, children, action, className, as: Heading = 'h2' }: StateProps) {
  return (
    <div
      role="alert"
      className={cn('grid justify-items-center gap-3 px-4 py-12 text-center', className)}
    >
      <svg aria-hidden="true" viewBox="0 0 220 72" className="mb-1 w-55 fill-none">
        {[-2, -1, 0, 1, 2].map((n) => (
          <g key={n} className="stroke-danger" strokeWidth="1.2" opacity=".7">
            <path d={`M4 36C44 36 60 ${36 + n * 7} 92 ${36 + n * 9}`} />
            <path d={`M128 ${36 - n * 9}C160 ${36 - n * 7} 176 36 216 36`} />
          </g>
        ))}
      </svg>
      <Heading className="text-2xl leading-tight">{title}</Heading>
      {children ? <div className="max-w-[46ch] text-muted">{children}</div> : null}
      {action ? <div className="mt-3">{action}</div> : null}
    </div>
  );
}

/** A message in the page flow. The danger tone is an alert, and other tones are a status. */
export function Notice({
  tone = 'neutral',
  title,
  children,
  className,
}: {
  tone?: 'neutral' | 'ok' | 'warn' | 'danger';
  title?: ReactNode;
  children?: ReactNode;
  className?: string;
}) {
  const tones = {
    neutral: 'bg-sunken text-ink',
    ok: 'bg-ok-soft text-ok',
    warn: 'bg-warn-soft text-warn',
    danger: 'bg-danger-soft text-danger',
  };
  return (
    <div
      role={tone === 'danger' ? 'alert' : 'status'}
      className={cn('rounded-field px-4 py-3', tones[tone], className)}
    >
      {title ? <p className="font-medium">{title}</p> : null}
      {children}
    </div>
  );
}
