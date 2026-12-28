import type { Metadata } from 'next';
import { PageHead, Panel, Section } from '@/components/page-head';
import { requireMe, serverApi } from '@/lib/api';
import { ConnectionList } from './connection-list';
import { FreshNotice } from './fresh-notice';
import { PasskeyList } from './passkey-list';
import { PasswordForm } from './password-form';
import { PhoneForm } from './phone-form';
import { SessionList } from './session-list';
import { TwoFactorSetup } from './two-factor-setup';

export const metadata: Metadata = { title: 'Security' };

export default async function SecurityPage() {
  const me = await requireMe();
  const api = await serverApi();
  const [{ data: sessions }, { data: connections }] = await Promise.all([
    api.sessions.list(),
    api.connections.list(),
  ]);
  return (
    <>
      <PageHead
        title="Security"
        intro="Use a passkey or an authenticator app. A password alone is easier to steal."
      />
      <FreshNotice freshUntil={me.session.freshUntil} />
      <Panel id="factors">
        <Section
          id="passkeys"
          title="Passkeys"
          intro="Sign in with your fingerprint, face or device PIN. This is the safest method."
        >
          <PasskeyList timeZone={me.user.timeZone} />
        </Section>
        <Section
          id="authenticator"
          title="Authenticator app"
          intro="After your password, you enter a code from an app on your phone."
        >
          <TwoFactorSetup enabled={me.user.twoFactorEnabled} authStrength={me.authStrength} />
        </Section>
        <Section
          id="phone"
          title="Phone number"
          intro="We send a code to make sure that the number is yours."
        >
          <PhoneForm number={me.user.phoneNumber} verified={me.user.phoneNumberVerified} />
        </Section>
        <Section
          id="password"
          title="Password"
          intro="A change ends your sessions on all other devices."
        >
          <PasswordForm />
        </Section>
        <Section
          id="sessions"
          title="Sessions"
          intro="These devices are signed in now. End a session that you do not know."
        >
          <SessionList timeZone={me.user.timeZone} sessions={sessions} />
        </Section>
        <Section
          id="connections"
          title="Connected applications"
          intro="These applications can act for you. Remove one that you do not use."
        >
          <ConnectionList timeZone={me.user.timeZone} connections={connections} />
        </Section>
      </Panel>
    </>
  );
}
