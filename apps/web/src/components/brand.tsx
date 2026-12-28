import Link from 'next/link';
import { PRODUCT_NAME } from '@/lib/brand';

export function Brand({ href = '/' }: { href?: string }) {
  return (
    <Link
      href={href}
      className="inline-flex min-h-11 items-center gap-2.5 rounded-full font-semibold text-xl tracking-tight"
    >
      <span aria-hidden="true" className="sphere size-6" />
      {PRODUCT_NAME}
    </Link>
  );
}
