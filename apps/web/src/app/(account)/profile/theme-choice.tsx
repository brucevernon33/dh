'use client';

import type { ThemeChoice } from '@dh/ui';
import { useTheme } from '@/components/providers';

const choices: { value: ThemeChoice; label: string; bead: string }[] = [
  { value: 'day', label: 'Day', bead: 'sphere' },
  { value: 'night', label: 'Night', bead: 'theme-bead-night' },
  { value: 'system', label: 'Same as device', bead: 'theme-bead-system' },
];

export function ThemeSetting() {
  const { theme, setTheme } = useTheme();
  return (
    <fieldset className="flex flex-wrap gap-2">
      <legend className="sr-only">Color theme</legend>
      {choices.map((choice) => (
        <label
          key={choice.value}
          className="flex min-h-13 cursor-pointer items-center gap-3 rounded-full border border-field-line py-1 pr-5 pl-2.5 hover:bg-sunken has-checked:border-ink has-checked:bg-sunken has-checked:ring-1 has-checked:ring-ink has-focus-visible:outline-3 has-focus-visible:outline-focus has-focus-visible:outline-offset-3"
        >
          <input
            type="radio"
            name="theme"
            value={choice.value}
            checked={theme === choice.value}
            onChange={() => setTheme(choice.value)}
            className="sr-only"
          />
          <span aria-hidden="true" className={`size-8 rounded-full ${choice.bead}`} />
          {choice.label}
        </label>
      ))}
    </fieldset>
  );
}
