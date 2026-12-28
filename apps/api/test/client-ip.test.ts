import { expect, it } from 'vitest';
import { createClientIp } from '../src/client-ip.ts';

const clientIp = createClientIp(['127.0.0.1/32', '::1/128', '10.0.0.0/8']);

it.each([
  ['uses the socket address without a proxy', '203.0.113.7', undefined, '203.0.113.7'],
  ['ignores the header from a sender that is not a proxy', '203.0.113.7', '1.2.3.4', '203.0.113.7'],
  ['uses the header from a proxy', '127.0.0.1', '203.0.113.7', '203.0.113.7'],
  ['ignores a false address at the left', '127.0.0.1', '1.2.3.4, 203.0.113.7', '203.0.113.7'],
  ['goes through more than one proxy', '127.0.0.1', '203.0.113.7, 10.1.2.3', '203.0.113.7'],
  [
    'reads an IPv4 address in an IPv6 socket',
    '::ffff:127.0.0.1',
    '::ffff:203.0.113.7',
    '203.0.113.7',
  ],
  ['reads an IPv6 address', '::1', '2001:db8::7', '2001:db8::7'],
  ['stops at text that is not an address', '127.0.0.1', '203.0.113.7, unknown', '127.0.0.1'],
])('%s', (_name, socket, forwarded, expected) => {
  expect(clientIp(socket, forwarded)).toBe(expected);
});

it('gives null if the socket address is not known', () => {
  expect(clientIp(undefined, '1.2.3.4')).toBeNull();
});

it.each(['10.0.0.0', '10.0.0.0/33', 'text/8', '::1/129', '10.0.0.0/'])(
  'refuses the incorrect range %s',
  (range) => {
    expect(() => createClientIp([range])).toThrow(/range/);
  },
);
