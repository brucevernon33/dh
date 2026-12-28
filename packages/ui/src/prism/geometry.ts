export type Box = { x: number; y: number; w: number; h: number };
type Point = { x: number; y: number };

export type Thread = { d: string; kind: 'in' | 'out'; color?: string };
export type LitPath = { inD: string | null; outD: string; from: Point; to: Point };
export type Threads = { threads: Thread[]; lit: LitPath | null };

export const SPECTRUM = ['#ff7fa8', '#ffb27a', '#f2cf6b', '#7fdcb4', '#6cbcff', '#b392ff'];

type Input = {
  orb: Box;
  contacts: Box[];
  needs: Box[];
  /** For each need, the index of the contact that starts its thread. */
  via: number[];
  /** The index of the selected need, or -1. */
  selected: number;
};

const round = (value: number) => Math.round(value * 10) / 10;

/** Calculates the threads from measured positions. Box x and y are the center. */
export function buildThreads({ orb, contacts, needs, via, selected }: Input): Threads {
  const firstNeed = needs[0] ?? contacts[0];
  if (!firstNeed || orb.w === 0) return { threads: [], lit: null };

  // The layout is vertical when the needs are below the sphere or the contacts are above it.
  const tall = needs[0]
    ? needs[0].y > orb.y + orb.h / 2
    : (contacts[0]?.y ?? 0) < orb.y - orb.h / 2;

  const curve = (a: Point, b: Point) => {
    const points = tall
      ? [a.x, (a.y + b.y) / 2, b.x, (a.y + b.y) / 2, b.x, b.y]
      : [(a.x + b.x) / 2, a.y, (a.x + b.x) / 2, b.y, b.x, b.y];
    const [x1, y1, x2, y2, x3, y3] = points.map(round);
    return `M${round(a.x)} ${round(a.y)}C${x1} ${y1} ${x2} ${y2} ${x3} ${y3}`;
  };
  const offset = (p: Point, d: number): Point =>
    tall ? { x: p.x + d, y: p.y } : { x: p.x, y: p.y + d };
  const lane = (index: number, count: number) => index - (count - 1) / 2;

  const entry = (index: number, count: number): Point =>
    tall
      ? { x: orb.x + lane(index, count) * 40, y: orb.y - orb.h * 0.44 }
      : { x: orb.x - orb.w * 0.44, y: orb.y + lane(index, count) * 46 };
  const exit = (index: number): Point =>
    tall
      ? { x: orb.x + lane(index, needs.length) * 40, y: orb.y + orb.h * 0.44 }
      : { x: orb.x + orb.w * 0.44, y: orb.y + lane(index, needs.length) * 46 };
  const end = (index: number): Point => {
    const card = needs[index] as Box;
    return tall
      ? { x: card.x + lane(index, needs.length) * (card.w / 2 - 26), y: card.y }
      : { x: card.x - card.w / 2 + 12, y: card.y };
  };

  const threads: Thread[] = [];
  const bundle = [-4, -3, -2, -1, 0, 1, 2, 3, 4];

  // One bundle for each need. A contact without a need also gets a bundle.
  const incoming = via.filter((index) => index >= 0);
  contacts.forEach((_, index) => {
    if (!incoming.includes(index)) incoming.push(index);
  });
  incoming.forEach((contactIndex, index) => {
    const contact = contacts[contactIndex];
    if (!contact) return;
    for (const j of bundle) {
      threads.push({ kind: 'in', d: curve(contact, offset(entry(index, incoming.length), j * 7)) });
    }
  });
  needs.forEach((_, index) => {
    for (const j of bundle) {
      threads.push({
        kind: 'out',
        color: SPECTRUM[(j + 4) % SPECTRUM.length] as string,
        d: curve(offset(exit(index), j * 7), offset(end(index), j * 2.5)),
      });
    }
  });

  if (selected < 0 || !needs[selected]) return { threads, lit: null };
  const contact = contacts[via[selected] ?? -1];
  const from = exit(selected);
  const to = end(selected);
  return {
    threads,
    lit: {
      inD: contact ? curve(contact, entry(selected, incoming.length)) : null,
      outD: curve(from, to),
      from,
      // A gradient with no width or height does not show, thus add one unit.
      to: tall ? { x: to.x + 1, y: to.y } : { x: to.x, y: to.y + 1 },
    },
  };
}
