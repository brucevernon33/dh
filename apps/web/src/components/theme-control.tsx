'use client';

import { ThemeSwitch } from '@dh/ui';
import { useTheme } from './providers';

export function ThemeControl() {
  const { theme, setTheme } = useTheme();
  return <ThemeSwitch value={theme} onChange={setTheme} />;
}
