'use client';

import { cn } from '@dh/ui';
import Link from 'next/link';
import { usePathname } from 'next/navigation';

type NavLinkProps = {
  href: string;
  label: string;
  exact?: boolean;
  /** Replaces the check of the path, for links that differ only in the query. */
  current?: boolean;
  className?: string;
};

export function NavLink({ href, label, exact = false, current: given, className }: NavLinkProps) {
  const path = usePathname();
  const current = given ?? (path === href || (!exact && path.startsWith(`${href}/`)));
  return (
    <Link
      href={href}
      aria-current={current ? 'page' : undefined}
      className={cn(
        'inline-flex min-h-11 items-center rounded-full px-4 transition-colors hover:bg-line aria-[current=page]:bg-lit aria-[current=page]:text-lit-ink aria-[current=page]:shadow-lift',
        className,
      )}
    >
      {label}
    </Link>
  );
}
