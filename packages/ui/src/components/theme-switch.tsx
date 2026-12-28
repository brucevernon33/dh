'use client';

import { DropdownMenu } from 'radix-ui';
import { cn } from '../lib/cn';

export type ThemeChoice = 'system' | 'day' | 'night';

const choices: { value: ThemeChoice; label: string }[] = [
  { value: 'day', label: 'Day' },
  { value: 'night', label: 'Night' },
  { value: 'system', label: 'Same as device' },
];

const beads: Record<ThemeChoice, string> = {
  day: 'sphere',
  night: 'theme-bead-night',
  system: 'theme-bead-system',
};

type ThemeSwitchProps = {
  value: ThemeChoice;
  onChange: (choice: ThemeChoice) => void;
  className?: string;
};

export function ThemeSwitch({ value, onChange, className }: ThemeSwitchProps) {
  return (
    <DropdownMenu.Root modal={false}>
      <DropdownMenu.Trigger
        aria-label="Color theme"
        className={cn(
          'grid size-11 shrink-0 place-items-center rounded-full transition-colors hover:bg-line',
          className,
        )}
      >
        <span aria-hidden="true" className="theme-bead-system size-6 rounded-full" />
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content
          align="end"
          sideOffset={8}
          className="z-50 min-w-52 rounded-panel border border-edge bg-surface p-1.5 text-ink shadow-float"
        >
          <DropdownMenu.RadioGroup
            aria-label="Color theme"
            value={value}
            onValueChange={(next) => onChange(next as ThemeChoice)}
          >
            {choices.map((choice) => (
              <DropdownMenu.RadioItem
                key={choice.value}
                value={choice.value}
                className="flex min-h-11 cursor-pointer select-none items-center gap-3 rounded-field px-3 outline-none data-[highlighted]:bg-line"
              >
                <span
                  aria-hidden="true"
                  className={cn('size-5 rounded-full', beads[choice.value])}
                />
                <span className="flex-1">{choice.label}</span>
                <DropdownMenu.ItemIndicator>
                  <svg
                    aria-hidden="true"
                    viewBox="0 0 14 11"
                    className="w-3.5 fill-none stroke-2 stroke-current"
                  >
                    <path d="m1 5.5 4 4 8-8.5" />
                  </svg>
                </DropdownMenu.ItemIndicator>
              </DropdownMenu.RadioItem>
            ))}
          </DropdownMenu.RadioGroup>
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}
