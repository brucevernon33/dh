import type { ThemeChoice } from '@dh/ui';

export const THEME_COOKIE = 'theme';

export function readTheme(value: string | undefined): ThemeChoice {
  return value === 'day' || value === 'night' ? value : 'system';
}
