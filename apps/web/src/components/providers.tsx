'use client';

import { type ThemeChoice, ToastProvider } from '@dh/ui';
import { createContext, type ReactNode, useContext, useState } from 'react';
import { THEME_COOKIE } from '@/lib/theme';

declare global {
  var __webpack_nonce__: string | undefined;
}

// Dialogs add one style element that stops the page scroll. Give it the nonce of the page.
if (typeof document !== 'undefined') {
  const nonce = document.querySelector<HTMLScriptElement>('script[nonce]')?.nonce;
  if (nonce) globalThis.__webpack_nonce__ = nonce;
}

type ThemeState = { theme: ThemeChoice; setTheme: (choice: ThemeChoice) => void };
const ThemeContext = createContext<ThemeState | null>(null);

function saveTheme(choice: ThemeChoice) {
  const root = document.documentElement;
  const secure = window.location.protocol === 'https:' ? '; Secure' : '';
  if (choice === 'system') {
    delete root.dataset.theme;
    // biome-ignore lint/suspicious/noDocumentCookie: Cookie Store is not in all browsers.
    document.cookie = `${THEME_COOKIE}=; Path=/; Max-Age=0; SameSite=Lax${secure}`;
  } else {
    root.dataset.theme = choice;
    // biome-ignore lint/suspicious/noDocumentCookie: Cookie Store is not in all browsers.
    document.cookie = `${THEME_COOKIE}=${choice}; Path=/; Max-Age=31536000; SameSite=Lax${secure}`;
  }
}

/** The server reads the theme cookie and writes data-theme, thus there is no flash. */
export function Providers({
  theme: initial,
  children,
}: {
  theme: ThemeChoice;
  children: ReactNode;
}) {
  const [theme, setThemeState] = useState(initial);
  const setTheme = (choice: ThemeChoice) => {
    saveTheme(choice);
    setThemeState(choice);
  };
  return (
    <ThemeContext value={{ theme, setTheme }}>
      <ToastProvider>{children}</ToastProvider>
    </ThemeContext>
  );
}

export function useTheme(): ThemeState {
  const state = useContext(ThemeContext);
  if (!state) throw new Error('useTheme must be inside Providers');
  return state;
}
