import type { Metadata } from 'next';
import { PhotoForm } from '@/components/image-form';
import { PageHead, Panel, Section } from '@/components/page-head';
import { requireMe, serverApi } from '@/lib/api';
import { formatDate, imageAddress } from '@/lib/text';
import { ProfileForm, TimeZoneForm } from './profile-form';
import { ThemeSetting } from './theme-choice';

export const metadata: Metadata = { title: 'Profile' };

export default async function ProfilePage() {
  const me = await requireMe();
  const countries = await (await serverApi())
    .countries()
    .then((result) => result.data)
    .catch(() => []);
  const country =
    countries.find((item) => item.code === me.user.countryCode)?.name ?? me.user.countryCode;

  const zones = [...new Set([me.user.timeZone, ...Intl.supportedValuesOf('timeZone')])].sort();

  return (
    <>
      <PageHead title="Profile" />
      <Panel>
        <Section
          id="photo-title"
          title="Photo"
          intro="A photo is optional. Signed-in people see it on your profile."
        >
          <PhotoForm name={me.user.name} src={imageAddress(me.imageId)} />
        </Section>
        <Section id="name-title" title="Your name">
          <ProfileForm name={me.user.name} />
        </Section>
        <Section id="zone-title" title="Dates and times">
          <TimeZoneForm value={me.user.timeZone} zones={zones} />
        </Section>
        <Section
          id="account-title"
          title="Account"
          intro="You cannot change your email address yet. If you move to a new country, confirm a phone number of that country on the page Security."
        >
          <dl className="grid gap-4 sm:grid-cols-2">
            {[
              ['Email', me.user.email],
              ['Country', country],
              ['Member since', formatDate(me.user.createdAt)],
            ].map(([label, value]) => (
              <div key={label}>
                <dt className="text-muted">{label}</dt>
                <dd className="text-lg [overflow-wrap:anywhere]">{value}</dd>
              </div>
            ))}
          </dl>
        </Section>
        <Section
          id="theme-title"
          title="Color theme"
          intro="This browser keeps your choice for one year."
        >
          <ThemeSetting />
        </Section>
      </Panel>
    </>
  );
}
