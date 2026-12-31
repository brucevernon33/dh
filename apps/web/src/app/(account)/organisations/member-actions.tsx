'use client';

import type { Invitation, Member, Organisation, OrganisationRole } from '@dh/api/client';
import { Field, Input, Select } from '@dh/ui';
import { useRouter } from 'next/navigation';
import { ConfirmDialog } from '@/components/confirm-dialog';
import { FormDialog } from '@/components/form-dialog';
import { FormProblem } from '@/components/reason-dialog';
import { api } from '@/lib/browser-api';
import { feeInput, isZeroAmount, parseMoney } from '@/lib/money';
import { memberRoleNames } from '@/lib/text';
import { text } from '@/lib/use-form';

/** What each role can do (rule 4.5). */
const ROLE_TEXT: Record<OrganisationRole, string> = {
  owner: 'controls the members and all other functions',
  admin: 'writes and approves needs, and controls agents',
  poster: 'writes needs',
  approver: 'approves needs and decides referrals',
  buyer: 'pays for referrals, promotions and agents with a monthly budget',
  finance: 'sees the organisation and its payments',
  viewer: 'sees the organisation',
};

function RoleField({ defaultValue }: { defaultValue: OrganisationRole }) {
  return (
    <Field label="Role">
      <Select name="role" defaultValue={defaultValue}>
        {Object.entries(ROLE_TEXT).map(([role, description]) => (
          <option key={role} value={role}>
            {memberRoleNames[role as OrganisationRole]}: {description}
          </option>
        ))}
      </Select>
    </Field>
  );
}
const roleOf = (data: FormData) => text(data, 'role') as OrganisationRole;

export function RequestCheck({ organisation }: { organisation: Organisation }) {
  return (
    <FormDialog
      trigger="Ask for a check"
      title="Ask for a check"
      description="Give the numbers as the register shows them. We send an email after the decision."
      confirm="Send request"
      confirmPending="Sending…"
      done="Request sent"
      action={(data) =>
        api.organisations.requestVerification(organisation.id, {
          registrationNumber: text(data, 'registrationNumber'),
          taxNumber: text(data, 'taxNumber'),
        })
      }
    >
      <Field label="Registration number">
        <Input
          name="registrationNumber"
          defaultValue={organisation.registrationNumber ?? ''}
          maxLength={50}
          autoComplete="off"
          required
        />
      </Field>
      <Field label="Tax number">
        <Input
          name="taxNumber"
          defaultValue={organisation.taxNumber ?? ''}
          maxLength={50}
          autoComplete="off"
          required
        />
      </Field>
    </FormDialog>
  );
}

export function InviteMember({ organisationId }: { organisationId: string }) {
  return (
    <FormDialog
      trigger="Invite a member"
      title="Invite a member"
      description="We send an email. The person signs in with this address to accept."
      confirm="Send invitation"
      confirmPending="Sending…"
      done="Invitation sent"
      action={(data) =>
        api.organisations.invite(organisationId, {
          email: text(data, 'email'),
          role: roleOf(data),
        })
      }
    >
      <Field label="Email address">
        <Input name="email" type="email" autoComplete="off" maxLength={254} required />
      </Field>
      <RoleField defaultValue="viewer" />
    </FormDialog>
  );
}

export function ChangeRole({ organisationId, member }: { organisationId: string; member: Member }) {
  return (
    <FormDialog
      trigger={`Change role of ${member.name}`}
      title="Change the role"
      description={`The new role of ${member.name} starts immediately.`}
      confirm="Save role"
      confirmPending="Saving…"
      done="Role changed"
      action={(data) => api.organisations.changeRole(organisationId, member.id, roleOf(data))}
    >
      <RoleField defaultValue={member.role} />
    </FormDialog>
  );
}

export function SetBudget({
  organisationId,
  member,
  currency,
}: {
  organisationId: string;
  member: Member;
  currency: string;
}) {
  return (
    <FormDialog
      trigger={`Set budget of ${member.name}`}
      title="Set the monthly budget"
      description={`${member.name} can pay this amount for the organisation in each month.`}
      confirm="Save budget"
      confirmPending="Saving…"
      done="Budget saved"
      action={(data) => {
        const value = text(data, 'budget').trim();
        const isZero = value === '' || isZeroAmount(value);
        const amount = isZero ? null : parseMoney(value, currency);
        if (amount === null && !isZero) {
          throw new FormProblem('Write the budget as a number.');
        }
        return api.organisations.setBudget(organisationId, member.id, amount);
      }}
    >
      <Field
        label={`Budget for each month in ${currency}`}
        hint="Without an amount, the buyer cannot spend."
      >
        <Input
          name="budget"
          inputMode="decimal"
          autoComplete="off"
          defaultValue={feeInput(member.monthlyBudget, currency)}
        />
      </Field>
    </FormDialog>
  );
}

export function RemoveMember({
  organisationId,
  member,
  isMe,
}: {
  organisationId: string;
  member: Member;
  isMe: boolean;
}) {
  const router = useRouter();
  return (
    <ConfirmDialog
      trigger={isMe ? 'Leave' : `Remove ${member.name}`}
      triggerVariant="quiet"
      title={isMe ? 'Leave this organisation?' : `Remove ${member.name}?`}
      description="The needs and the other records stay with the organisation. An owner can send a new invitation later."
      confirm={isMe ? 'Leave organisation' : 'Remove member'}
      confirmPending="Removing…"
      danger
      done={isMe ? 'You left the organisation' : 'Member removed'}
      action={async () => {
        await api.organisations.removeMember(organisationId, member.id);
        if (isMe) router.push('/organisations');
      }}
    />
  );
}

export function CancelInvitation({
  organisationId,
  invitation,
}: {
  organisationId: string;
  invitation: Invitation;
}) {
  return (
    <ConfirmDialog
      trigger={`Cancel invitation for ${invitation.email}`}
      triggerVariant="quiet"
      title="Cancel this invitation?"
      description="The person can no longer accept it."
      confirm="Cancel invitation"
      confirmPending="Cancelling…"
      danger
      done="Invitation cancelled"
      action={() => api.organisations.cancelInvitation(organisationId, invitation.id)}
    />
  );
}

export function AnswerInvitation({ id, name }: { id: string; name: string }) {
  return (
    <div className="flex flex-wrap gap-2">
      <ConfirmDialog
        trigger={`Accept ${name}`}
        title={`Become a member of ${name}?`}
        description="The members of the organisation see your name and your role."
        confirm="Accept invitation"
        confirmPending="Accepting…"
        done="You are a member now"
        action={() => api.organisations.answerInvitation(id, true)}
      />
      <ConfirmDialog
        trigger={`Decline ${name}`}
        triggerVariant="quiet"
        title="Decline this invitation?"
        description="The organisation can send a new invitation later."
        confirm="Decline invitation"
        confirmPending="Declining…"
        danger
        done="Invitation declined"
        action={() => api.organisations.answerInvitation(id, false)}
      />
    </div>
  );
}
