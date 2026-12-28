import { type ClassValue, clsx } from 'clsx';
import { extendTailwindMerge } from 'tailwind-merge';

const merge = extendTailwindMerge({
  extend: { theme: { radius: ['field', 'panel', 'card'], shadow: ['lift', 'float'] } },
});

export function cn(...inputs: ClassValue[]): string {
  return merge(clsx(inputs));
}
