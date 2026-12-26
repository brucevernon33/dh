'use client';

import { Badge, Tabs, TabsContent, TabsList, TabsTrigger } from '@dh/ui';

const rows = [
  { label: 'Skill', before: 'Finance, 9 years', after: 'Finance, 9 years' },
  { label: 'City', before: 'Pune', after: 'Pune' },
  { label: 'Name', before: null, after: 'Asha Rao' },
  { label: 'Email', before: null, after: 'asha@example.com' },
  { label: 'Phone', before: null, after: '+91 00000 00000' },
];

function Profile({ consent }: { consent: boolean }) {
  return (
    <div className="glass rounded-card p-6 sm:p-8">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-2xl tracking-display">Finance lead, Pune</p>
        <Badge tone={consent ? 'ok' : 'warn'}>
          {consent ? 'Consent given' : 'Waiting for consent'}
        </Badge>
      </div>
      <dl className="mt-5">
        {rows.map((row) => {
          const value = consent ? row.after : row.before;
          return (
            <div
              key={row.label}
              className="grid min-h-13 grid-cols-[5.5rem_minmax(0,1fr)] items-center gap-3 border-line border-t"
            >
              <dt className="text-muted">{row.label}</dt>
              <dd className="[overflow-wrap:anywhere]">
                {value ?? (
                  <span className="flex items-center gap-3">
                    <span
                      aria-hidden="true"
                      className="h-2.5 w-24 rounded-full bg-[linear-gradient(90deg,#ff86ae,#ffbf8a,#a9f0cf,#83ccff,#c3a4ff)] opacity-60"
                    />
                    Hidden
                  </span>
                )}
              </dd>
            </div>
          );
        })}
      </dl>
    </div>
  );
}

export function ConsentDemo() {
  return (
    <Tabs defaultValue="before">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <TabsList aria-label="What the requester sees">
          <TabsTrigger value="before">Before consent</TabsTrigger>
          <TabsTrigger value="after">After consent</TabsTrigger>
        </TabsList>
        <span className="text-[0.9375rem]">Example person</span>
      </div>
      <TabsContent value="before">
        <Profile consent={false} />
      </TabsContent>
      <TabsContent value="after">
        <Profile consent />
      </TabsContent>
    </Tabs>
  );
}
