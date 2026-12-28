import type { ComponentProps } from 'react';
import { cn } from '../lib/cn';

/*
 * On a small screen, CSS changes the rows into labelled lists. That CSS removes the table
 * semantics in some browsers, thus each part has an explicit role.
 */
export function Table({ className, label, ...props }: ComponentProps<'table'> & { label: string }) {
  return (
    <table
      // biome-ignore lint/a11y/noRedundantRoles: the stacked layout changes "display".
      role="table"
      aria-label={label}
      className={cn('stack-table w-full border-collapse text-[0.9375rem] tabular-nums', className)}
      {...props}
    />
  );
}

export function TableHead(props: ComponentProps<'thead'>) {
  // biome-ignore lint/a11y/noRedundantRoles: the stacked layout changes "display".
  return <thead role="rowgroup" {...props} />;
}

export function TableBody(props: ComponentProps<'tbody'>) {
  // biome-ignore lint/a11y/noRedundantRoles: the stacked layout changes "display".
  return <tbody role="rowgroup" {...props} />;
}

export function TableRow({ className, ...props }: ComponentProps<'tr'>) {
  return (
    <tr
      // biome-ignore lint/a11y/noRedundantRoles: the stacked layout changes "display".
      role="row"
      className={cn('border-line border-b [tbody>&]:last:border-0', className)}
      {...props}
    />
  );
}

export function TableHeader({ className, ...props }: ComponentProps<'th'>) {
  return (
    <th
      // biome-ignore lint/a11y/noRedundantRoles: the stacked layout changes "display".
      role="columnheader"
      scope="col"
      className={cn('py-2.5 pr-4 text-left font-normal text-muted', className)}
      {...props}
    />
  );
}

export function TableCell({
  className,
  label,
  ...props
}: ComponentProps<'td'> & { label?: string }) {
  return (
    <td
      // biome-ignore lint/a11y/noRedundantRoles: the stacked layout changes "display".
      role="cell"
      data-label={label}
      className={cn(
        'align-middle min-[900px]:h-13 min-[900px]:py-1.5 min-[900px]:pr-4 min-[900px]:last:pr-0',
        className,
      )}
      {...props}
    />
  );
}
