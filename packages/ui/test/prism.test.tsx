import { act, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { renderToString } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { Prism, type PrismContact, type PrismNeed } from '../src';
import { resizeCallbacks } from './setup';

const contacts: PrismContact[] = [
  { id: 'a', name: 'Asha' },
  { id: 'm', name: 'Marco' },
  { id: 'k', name: 'Agent K7' },
];
const needs: PrismNeed[] = [
  { id: 'n1', reward: '₹60,000', title: 'Finance lead', detail: 'Job, Pune', contactId: 'm' },
  { id: 'n2', reward: '$450', title: 'Packaging supplier', detail: 'Service', contactId: 'a' },
  { id: 'n3', reward: '$1.20', title: 'Import checker', detail: 'AI agent', contactId: 'k' },
];

/** Positions of a wide layout. "shift" moves the cards to simulate a resize. */
let shift = 0;
beforeEach(() => {
  shift = 0;
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
    const part = this.getAttribute('data-prism');
    const index = part ? [...document.querySelectorAll(`[data-prism="${part}"]`)].indexOf(this) : 0;
    if (part === 'orb') return new DOMRect(300, 0, 400, 400);
    if (part === 'bead') return new DOMRect(20, index * 150, 62, 62);
    if (part === 'need') return new DOMRect(900 + shift, index * 140, 300, 120);
    return new DOMRect(0, 0, 1200, 420);
  });
});
afterEach(() => vi.restoreAllMocks());

function Controlled({ count = 3, people = 3 }: { count?: number; people?: number }) {
  const [selected, setSelected] = useState<string | null>('n1');
  return (
    <Prism
      contacts={contacts.slice(0, people)}
      needs={needs.slice(0, count)}
      pending={{ label: 'Pending rewards', amount: '₹84,500' }}
      selectedId={selected}
      onSelect={setSelected}
      emptyContacts="No contacts yet"
      emptyNeeds="No needs yet"
    />
  );
}

const paths = (kind: string) => document.querySelectorAll(`.prism-threads .${kind}`);

describe('Prism', () => {
  test('selects a need with the keyboard and lights its contact', async () => {
    const user = userEvent.setup();
    render(<Controlled />);
    const first = screen.getByRole('button', { name: /Finance lead/ });
    const second = screen.getByRole('button', { name: /Packaging supplier/ });
    expect(first.getAttribute('aria-pressed')).toBe('true');
    expect(screen.getByText('Marco').getAttribute('data-lit')).toBe('true');

    await user.tab();
    expect(document.activeElement).toBe(first);
    await user.keyboard('{ArrowDown}');
    expect(document.activeElement).toBe(second);
    await user.keyboard('{Enter}');
    expect(second.getAttribute('aria-pressed')).toBe('true');
    expect(first.getAttribute('aria-pressed')).toBe('false');
    expect(screen.getByText('Asha').getAttribute('data-lit')).toBe('true');

    await user.keyboard('{ArrowUp}{ArrowUp}');
    expect(document.activeElement?.textContent).toContain('Import checker');
    await user.keyboard(' ');
    expect(screen.getByText('Agent K7').getAttribute('data-lit')).toBe('true');
  });

  test('the light goes to the selected card', async () => {
    const user = userEvent.setup();
    render(<Controlled />);
    const end = () => paths('hot')[1]?.getAttribute('d')?.split(' ').slice(-2).join(' ');
    expect(end()).toBe('912 60');
    await user.click(screen.getByRole('button', { name: /Import checker/ }));
    expect(end()).toBe('912 340');
  });

  test('draws again after a resize', () => {
    render(<Controlled />);
    const before = paths('hot')[1]?.getAttribute('d');
    shift = 80;
    act(() => {
      for (const callback of resizeCallbacks) callback();
    });
    expect(paths('hot')[1]?.getAttribute('d')).not.toBe(before);
    expect(paths('hot')[1]?.getAttribute('d')).toMatch(/992 60$/);
  });

  test.each([
    [0, 0, 27, 9],
    [0, 3, 27, 9],
    [1, 1, 9, 9],
    [2, 1, 18, 18],
    [3, 0, 27, 27],
    [3, 3, 27, 27],
  ])('operates with %i needs and %i contacts', (count, people, incoming, outgoing) => {
    render(<Controlled count={count} people={people} />);
    expect(screen.queryAllByRole('button')).toHaveLength(count);
    expect(paths('in')).toHaveLength(incoming);
    expect(paths('out')).toHaveLength(outgoing);
    expect(document.querySelector('svg')?.innerHTML).not.toMatch(/NaN|undefined/);
    expect(Boolean(screen.queryByText('No needs yet'))).toBe(count === 0);
    expect(Boolean(screen.queryByText('No contacts yet'))).toBe(people === 0);
    expect(paths('hot')).toHaveLength(count === 0 ? 0 : people === 0 ? 1 : 2);
  });

  test('shows a maximum of three items', () => {
    const extra = { id: 'n4', reward: '$9', title: 'Fourth', detail: 'Lead' };
    render(
      <Prism
        contacts={contacts}
        needs={[...needs, extra]}
        pending={{ label: 'Pending rewards' }}
        selectedId={null}
        onSelect={() => {}}
      />,
    );
    expect(within(screen.getByRole('list', { name: 'Needs' })).getAllByRole('button')).toHaveLength(
      3,
    );
    expect(paths('hot')).toHaveLength(0);
  });

  test('the server output has the content before JavaScript runs', () => {
    const html = renderToString(<Controlled />);
    for (const text of ['Marco', 'Pending rewards', '₹84,500', '₹60,000', 'Finance lead']) {
      expect(html).toContain(text);
    }
    expect(html).toContain('aria-pressed="true"');
    expect(html).toContain('data-lit="true"');
    // Style attributes are not necessary, thus a strict policy cannot break the picture.
    expect(html).not.toContain('style=');
  });
});
