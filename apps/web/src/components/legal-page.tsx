import { Badge } from '@dh/ui';
import { connection } from 'next/server';
import { completeLegal, readLegal } from '@/lib/legal';
import { PublicPage } from './public-chrome';

type LegalPageProps = {
  title: string;
  intro: string;
  /** The introduction of a text that is not approved. */
  draftIntro: string;
  /** The rule number in the specification, and the text. */
  items: [string, string][];
};

/** Shows a legal text with the settings of the owner. A value in [BRACKETS] is not complete. */
export async function LegalPage({ title, intro, draftIntro, items }: LegalPageProps) {
  // The settings come at run time. Thus, one build operates everywhere.
  await connection();
  const { values, isDraft } = readLegal(process.env);
  return (
    <PublicPage calm>
      <article className="shell pt-10 sm:pt-16">
        {isDraft && <Badge tone="warn">Draft</Badge>}
        <h1 className="mt-4 text-[clamp(2.25rem,5vw,4rem)] leading-[1.02] tracking-display">
          {title}
        </h1>
        <p className="mt-5 max-w-[60ch] text-lg text-muted">{isDraft ? draftIntro : intro}</p>
        <ol className="mt-12 max-w-[46rem]">
          {items.map(([number, text]) => (
            <li
              key={number}
              className="grid grid-cols-[3.75rem_minmax(0,1fr)] border-line border-t py-5"
            >
              <span className="text-muted tabular-nums">{number}</span>
              <p className="text-lg">
                {completeLegal(text, values)
                  .split(/(\[[^\]]+\])/)
                  .map((part) =>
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
