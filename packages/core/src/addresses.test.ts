import { expect, it } from 'vitest';
import { isPrivateHost, isPublicAddress } from './addresses.ts';

it.each([
  '127.0.0.1',
  '0.0.0.0',
  '10.1.2.3',
  '100.64.0.1',
  '169.254.169.254',
  '172.31.255.255',
  '192.168.1.1',
  '224.0.0.1',
  '255.255.255.255',
  '::',
  '::1',
  '::ffff:127.0.0.1',
  '::ffff:8.8.8.8',
  '64:ff9b::7f00:1',
  'fc00::1',
  'fe80::1',
  'ff02::1',
  '2001:db8::1',
  '2002:7f00:1::',
  'example.com',
  '',
])('refuses the address %s', (address) => expect(isPublicAddress(address)).toBe(false));

it.each(['8.8.8.8', '172.32.0.1', '2606:4700::1111'])('permits the address %s', (address) =>
  expect(isPublicAddress(address)).toBe(true),
);

it('refuses a host that is not a public name', () => {
  for (const host of ['localhost', 'a.localhost', 'db.internal', '10.0.0.1', '[::1]', 'server']) {
    expect(isPrivateHost(host)).toBe(true);
  }
  expect(isPrivateHost('partner.example')).toBe(false);
});
