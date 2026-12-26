'use client';

import {
  type KeyboardEvent,
  type ReactNode,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import { cn } from '../lib/cn';
import { type Box, buildThreads, SPECTRUM, type Threads } from './geometry';

export type PrismContact = { id: string; name: string };
export type PrismNeed = {
  id: string;
  /** The reward as display text, for example "₹60,000". */
  reward: string;
  title: string;
  detail: string;
  /** The contact that can fill the need. */
  contactId?: string;
};
export type PrismPending = { label: string; amount?: string; note?: ReactNode; action?: ReactNode };

export type PrismProps = {
  contacts: PrismContact[];
  needs: PrismNeed[];
  pending: PrismPending;
  selectedId: string | null;
  onSelect: (id: string) => void;
  /** Shows in place of the contacts when there are none. */
  emptyContacts?: string;
  /** Shows in place of the needs when there are none. */
  emptyNeeds?: ReactNode;
  className?: string;
};

const MAX_ITEMS = 3;
const useBrowserLayoutEffect = typeof window === 'undefined' ? useEffect : useLayoutEffect;
const NO_THREADS: Threads = { threads: [], lit: null };

export function Prism({
  contacts: allContacts,
  needs: allNeeds,
  pending,
  selectedId,
  onSelect,
  emptyContacts = 'No contacts yet',
  emptyNeeds = 'No needs yet',
  className,
}: PrismProps) {
  const gradientId = useId();
  const stage = useRef<HTMLDivElement>(null);
  const [drawing, setDrawing] = useState<Threads>(NO_THREADS);

  const contacts = allContacts.slice(0, MAX_ITEMS);
  const needs = allNeeds.slice(0, MAX_ITEMS);
  const via = needs.map((need, index) => {
    const named = contacts.findIndex((contact) => contact.id === need.contactId);
    return named >= 0 ? named : contacts.length > 0 ? index % contacts.length : -1;
  });
  const selected = needs.findIndex((need) => need.id === selectedId);
  const litContact = selected >= 0 ? via[selected] : -1;
  const layoutKey = `${contacts.length}|${via.join()}|${selected}`;

  // biome-ignore lint/correctness/useExhaustiveDependencies: layoutKey represents the lists.
  const draw = useCallback(() => {
    const root = stage.current;
    const orb = root?.querySelector('[data-prism="orb"]');
    if (!root || !orb) return;
    const origin = root.getBoundingClientRect();
    const box = (element: Element): Box => {
      const rect = element.getBoundingClientRect();
      return {
        x: rect.left - origin.left + rect.width / 2,
        y: rect.top - origin.top + rect.height / 2,
        w: rect.width,
        h: rect.height,
      };
    };
    const beads = [...root.querySelectorAll('[data-prism="bead"]')].map(box);
    const cards = [...root.querySelectorAll('[data-prism="need"]')].map(box);
    setDrawing(
      buildThreads({
        orb: box(orb),
        contacts: beads,
        needs: cards,
        via: needs.length > 0 ? via : cards.map(() => 0),
        selected,
      }),
    );
  }, [layoutKey]);

  useBrowserLayoutEffect(() => {
    draw();
    const root = stage.current;
    if (!root) return;
    const observer = new ResizeObserver(draw);
    observer.observe(root);
    for (const part of root.querySelectorAll('[data-prism]')) observer.observe(part);
    let active = true;
    document.fonts?.ready.then(() => {
      if (active) draw();
    });
    return () => {
      active = false;
      observer.disconnect();
    };
  }, [draw]);

  // Tab goes to each need. The arrow keys also move the focus between needs.
  const moveFocus = (event: KeyboardEvent<HTMLUListElement>) => {
    const step = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 }[event.key];
    if (!step) return;
    const buttons = [...event.currentTarget.querySelectorAll('button')];
    const current = buttons.indexOf(document.activeElement as HTMLButtonElement);
    if (current < 0) return;
    event.preventDefault();
    buttons[(current + step + buttons.length) % buttons.length]?.focus();
  };

  const { threads, lit } = drawing;
  return (
    <div
      className={cn(
        'prism',
        (needs.length === 0 || contacts.length === 0) && 'prism-empty',
        className,
      )}
    >
      <div className="prism-stage" ref={stage}>
        {threads.length > 0 ? (
          <svg className="prism-threads" aria-hidden="true" data-testid="prism-threads">
            {threads.map((thread, index) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: threads have no identity.
              <path key={index} className={thread.kind} d={thread.d} stroke={thread.color} />
            ))}
            {lit ? (
              <>
                <defs>
                  <linearGradient
                    id={gradientId}
                    gradientUnits="userSpaceOnUse"
                    x1={lit.from.x}
                    y1={lit.from.y}
                    x2={lit.to.x}
                    y2={lit.to.y}
                  >
                    {SPECTRUM.map((color, index) => (
                      <stop key={color} offset={index / 5} stopColor={color} />
                    ))}
                  </linearGradient>
                </defs>
                {lit.inD ? <path className="hot" stroke={SPECTRUM[0]} d={lit.inD} /> : null}
                <path className="hot" stroke={`url(#${gradientId})`} d={lit.outD} />
                {lit.inD ? <path className="run" d={lit.inD} /> : null}
                <path className="run" d={lit.outD} />
              </>
            ) : null}
          </svg>
        ) : null}

        {contacts.length > 0 ? (
          <ul className="prism-contacts" aria-label="Contacts" data-count={contacts.length}>
            {contacts.map((contact, index) => (
              <li key={contact.id} className="prism-contact" data-lit={index === litContact}>
                <span className="sphere prism-bead" data-prism="bead" />
                {contact.name}
              </li>
            ))}
          </ul>
        ) : (
          <div className="prism-contacts" data-count={MAX_ITEMS}>
            {[null, emptyContacts, null].map((label, index) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: three equal places without data.
              <div key={index} className="prism-contact">
                <span className="sphere prism-bead prism-bead-empty" data-prism="bead" />
                {label ?? '\u00a0'}
              </div>
            ))}
          </div>
        )}

        <div className="prism-orb" data-prism="orb">
          <span>{pending.label}</span>
          {pending.amount ? <span className="prism-amount">{pending.amount}</span> : null}
          {pending.note ? <div className="prism-note">{pending.note}</div> : null}
          {pending.action ? <div className="mt-3.5">{pending.action}</div> : null}
        </div>

        {needs.length > 0 ? (
          <ul className="prism-needs" aria-label="Needs" onKeyDown={moveFocus}>
            {needs.map((need) => (
              <li key={need.id}>
                <button
                  type="button"
                  className="glass prism-need"
                  data-prism="need"
                  aria-pressed={need.id === selectedId}
                  onClick={() => onSelect(need.id)}
                >
                  <span className="prism-reward">{need.reward}</span>
                  <span className="block font-medium text-lg">{need.title}</span>
                  <span className="block text-[0.9375rem]">{need.detail}</span>
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <div className="prism-needs">
            <div className="glass prism-need" data-prism="need">
              {emptyNeeds}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
