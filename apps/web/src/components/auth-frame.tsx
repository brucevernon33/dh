import type { ReactNode } from 'react';
import { Brand } from './brand';
import { ThemeControl } from './theme-control';

const spectrum = [1, 2, 3, 4, 5, 6];
const lanes = [-4, -3, -2, -1, 0, 1, 2, 3, 4];

/** A glass sphere at the side sends its threads to the form. */
function SideSphere() {
  return (
    <div aria-hidden="true" className="auth-scene">
      <svg
        aria-hidden="true"
        viewBox="0 0 400 300"
        preserveAspectRatio="none"
        className="auth-threads"
      >
        {lanes.map((lane, index) => (
          <path
            key={lane}
            d={`M0 ${150 + lane * 11}C170 ${150 + lane * 11} 190 ${150 + lane * 4} 400 ${150 + lane * 4}`}
            stroke={`var(--spectrum-${spectrum[index % 6]})`}
            vectorEffect="non-scaling-stroke"
          />
        ))}
      </svg>
      <div className="prism-orb auth-orb" />
    </div>
  );
}

export function AuthFrame({
  title,
  intro,
  children,
}: {
  title: string;
  intro?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="atmosphere relative flex min-h-dvh flex-col overflow-clip">
      <header className="shell relative z-10 flex items-center justify-between py-4">
        <Brand />
        <div className="-mr-2.5">
          <ThemeControl />
        </div>
      </header>
      <main
        id="main"
        tabIndex={-1}
        className="shell relative grid flex-1 items-center pt-24 pb-14 outline-none sm:pt-28 lg:grid-cols-[minmax(0,1fr)_minmax(0,30rem)] lg:pt-4"
      >
        <SideSphere />
        <div className="relative mx-auto w-full max-w-[30rem] rounded-card border border-edge bg-surface p-6 shadow-float sm:p-10 lg:col-start-2">
          <h1 className="text-[2.125rem] leading-[1.08]">{title}</h1>
          {intro ? <p className="mt-2.5 text-muted">{intro}</p> : null}
          <div className="mt-7">{children}</div>
        </div>
      </main>
    </div>
  );
}
