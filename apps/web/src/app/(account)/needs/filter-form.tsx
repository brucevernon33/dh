import { NEED_TYPES } from '@dh/api/client';
import { Button, Checkbox, Field, Input, Select } from '@dh/ui';
import Link from 'next/link';
import { DAYS, DISTANCES, SCORES, type SearchData } from '@/lib/search';
import { needTypeNames } from '@/lib/text';

const MORE = ['state', 'locality', 'category', 'reward', 'days', 'score', 'remote'];

/** A usual form that changes the address. Thus, it operates without scripts. */
export function FilterForm({
  countries,
  places,
  query,
}: SearchData & { query: Record<string, string> }) {
  const states = [...new Set(places.map((place) => place.state))].sort();
  return (
    <form
      className="mb-4 grid gap-4"
      aria-label="Filter"
      // The server gives new values after each search.
      key={JSON.stringify(query)}
    >
      <div className="flex flex-wrap items-end gap-3">
        <Field label="Words" className="min-w-60 flex-[2]">
          <Input name="words" type="search" defaultValue={query.words} maxLength={300} />
        </Field>
        <Field label="Type" className="min-w-36 flex-1">
          <Select name="type" defaultValue={query.type ?? ''}>
            <option value="">All types</option>
            {NEED_TYPES.map((item) => (
              <option key={item} value={item}>
                {needTypeNames[item]}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Country" className="min-w-36 flex-1">
          <Select name="country" defaultValue={query.country ?? ''}>
            <option value="">All countries</option>
            {countries.map((item) => (
              <option key={item.code} value={item.code}>
                {item.name}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="City" className="min-w-36 flex-1">
          <Select name="place" defaultValue={query.place ?? ''}>
            <option value="">All cities</option>
            {countries.map((country) => (
              <optgroup key={country.code} label={country.name}>
                {places
                  .filter((place) => place.countryCode === country.code)
                  .map((place) => (
                    <option key={place.id} value={place.id}>
                      {place.city}
                    </option>
                  ))}
              </optgroup>
            ))}
          </Select>
        </Field>
        <Field label="Distance" className="min-w-36 flex-1">
          <Select name="distance" defaultValue={query.distance ?? ''}>
            <option value="">In the city</option>
            {DISTANCES.map((distance) => (
              <option key={distance} value={distance}>
                {distance} km or less
              </option>
            ))}
          </Select>
        </Field>
      </div>
      <p className="text-[0.9375rem] text-muted">The distance starts at the center of the city.</p>
      <details open={MORE.some((name) => query[name])}>
        <summary className="inline-flex min-h-11 cursor-pointer items-center text-link">
          More filters
        </summary>
        <div className="mt-2 grid items-start gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <Field label="State">
            <Select name="state" defaultValue={query.state ?? ''}>
              <option value="">All states</option>
              {states.map((state) => (
                <option key={state} value={state}>
                  {state}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Locality">
            <Input name="locality" defaultValue={query.locality} maxLength={100} />
          </Field>
          <Field label="Category">
            <Input name="category" defaultValue={query.category} maxLength={60} />
          </Field>
          <Field label="Smallest reward" hint="Select a country too. It gives the currency.">
            <Input
              name="reward"
              inputMode="decimal"
              autoComplete="off"
              defaultValue={query.reward}
            />
          </Field>
          <Field label="Published">
            <Select name="days" defaultValue={query.days ?? ''}>
              <option value="">At any time</option>
              {DAYS.map((days) => (
                <option key={days} value={days}>
                  {days === 1 ? 'In the last day' : `In the last ${days} days`}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Success score of the requester">
            <Select name="score" defaultValue={query.score ?? ''}>
              <option value="">All, also new</option>
              {SCORES.map((score) => (
                <option key={score} value={score}>
                  {score} or more
                </option>
              ))}
            </Select>
          </Field>
          <Checkbox
            name="remote"
            value="true"
            label="Remote is possible"
            defaultChecked={query.remote === 'true'}
          />
        </div>
      </details>
      <div className="flex flex-wrap gap-2">
        <Button type="submit">Search</Button>
        {Object.keys(query).length > 0 ? (
          <Button asChild variant="quiet">
            <Link href="/needs">Clear</Link>
          </Button>
        ) : null}
      </div>
    </form>
  );
}
