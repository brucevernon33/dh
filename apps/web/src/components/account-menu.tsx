'use client';

import { Avatar, Menu, MenuContent, MenuItem, MenuTrigger, useToast } from '@dh/ui';
import Link from 'next/link';
import { authClient, authMessage } from '@/lib/auth-client';

type AccountMenuProps = { name: string; email: string; image: string | null };

export function AccountMenu({ name, email, image }: AccountMenuProps) {
  const toast = useToast();
  const signOut = async () => {
    const result = await authClient.signOut();
    if (result.error) {
      toast({
        title: 'You are still signed in',
        description: authMessage(result.error),
        tone: 'danger',
      });
      return;
    }
    window.location.assign('/');
  };
  return (
    <Menu>
      <MenuTrigger className="rounded-full transition-transform hover:scale-105">
        <Avatar name={name} src={image} />
        <span className="sr-only">Account of {name}</span>
      </MenuTrigger>
      <MenuContent>
        <div className="max-w-72 px-3 pt-2 pb-3">
          <p className="truncate font-medium">{name}</p>
          <p className="truncate text-[0.9375rem] text-muted">{email}</p>
        </div>
        <MenuItem asChild>
          <Link href="/plan">Plan</Link>
        </MenuItem>
        <MenuItem asChild>
          <Link href="/earnings">Earnings</Link>
        </MenuItem>
        <MenuItem asChild>
          <Link href="/opportunities/mine">Opportunities</Link>
        </MenuItem>
        <MenuItem asChild>
          <Link href="/promotions">Promotions</Link>
        </MenuItem>
        <MenuItem asChild>
          <Link href="/agents">Agents</Link>
        </MenuItem>
        <MenuItem asChild>
          <Link href="/payments">Payments</Link>
        </MenuItem>
        <MenuItem asChild>
          <Link href="/profile">Profile</Link>
        </MenuItem>
        <MenuItem asChild>
          <Link href="/security">Security</Link>
        </MenuItem>
        <MenuItem asChild>
          <Link href="/organisations">Organisations</Link>
        </MenuItem>
        <MenuItem asChild>
          <Link href="/partner">Partner access</Link>
        </MenuItem>
        <MenuItem asChild>
          <Link href="/my-data">Your data</Link>
        </MenuItem>
        <MenuItem asChild>
          <Link href="/moderation">Removed items</Link>
        </MenuItem>
        <MenuItem onSelect={signOut}>Sign out</MenuItem>
      </MenuContent>
    </Menu>
  );
}
