import { Badge } from '@dh/ui';
import { PublicPage } from './public-chrome';

type LegalPageProps = {
  title: string;
  intro: string;
  /** The rule number in the specification, and the text. */
  items: [string, string][];
};

/** Shows draft legal text. A value in [BRACKETS] is not complete. */
export function LegalPage({ title, intro, items }: LegalPageProps) {
  return (
    <PublicPage calm>
      <article className="shell pt-10 sm:pt-16">
        <Badge tone="warn">Draft</Badge>
        <h1 className="mt-4 text-[clamp(2.25rem,5vw,4rem)] leading-[1.02] tracking-display">
          {title}
        </h1>
        <p className="mt-5 max-w-[60ch] text-lg text-muted">{intro}</p>
        <ol className="mt-12 max-w-[46rem]">
          {items.map(([number, text]) => (
            <li
              key={number}
              className="grid grid-cols-[3.75rem_minmax(0,1fr)] border-line border-t py-5"
            >
              <span className="text-muted tabular-nums">{number}</span>
              <p className="text-lg">
                {text.split(/(\[[^\]]+\])/).map((part) =>
                  part.startsWith('[') ? (
                    <mark key={part} className="rounded-md bg-warn-soft px-1.5 text-warn">
                      {part}
                    </mark>
                  ) : (
                    part
                  ),
                )}
              </p>
            </li>
          ))}
        </ol>
      </article>
    </PublicPage>
  );
}
