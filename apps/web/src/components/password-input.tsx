'use client';

import { Input } from '@dh/ui';
import { type ComponentProps, useState } from 'react';

export function PasswordInput(props: Omit<ComponentProps<typeof Input>, 'type'>) {
  const [visible, setVisible] = useState(false);
  return (
    <span className="relative block">
      <Input
        {...props}
        type={visible ? 'text' : 'password'}
        autoCapitalize="none"
        spellCheck={false}
        className="pr-20"
      />
      <button
        type="button"
        aria-label={visible ? 'Hide password' : 'Show password'}
        onClick={() => setVisible(!visible)}
        className="absolute top-1/2 right-1 min-h-11 min-w-16 -translate-y-1/2 rounded-field px-3 text-[0.9375rem] text-muted hover:text-ink"
      >
        {visible ? 'Hide' : 'Show'}
      </button>
    </span>
  );
}
