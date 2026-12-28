import { BlockList, isIP } from 'node:net';

/*
 * A partner or an administrator can write an address, and the server then connects to it.
 * These functions prevent a connection to the internal network.
 */

const PRIVATE_NAME = /(^|\.)(localhost|local|internal)$/;

/** Only a public name is correct. An IP address or a name without a dot is not. */
export const isPrivateHost = (hostname: string): boolean =>
  hostname.startsWith('[') ||
  isIP(hostname) !== 0 ||
  PRIVATE_NAME.test(hostname) ||
  !hostname.includes('.');

/** The IPv4 groups of RFC 6890 that are not public. */
const special4 = new BlockList();
for (const [network, prefix] of [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.0.2.0', 24],
  ['192.88.99.0', 24],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['198.51.100.0', 24],
  ['203.0.113.0', 24],
  ['224.0.0.0', 4],
  ['240.0.0.0', 4],
] as const) {
  special4.addSubnet(network, prefix, 'ipv4');
}
/** Only this group is public in IPv6. It does not contain `::1`, `fc00::/7` or `::ffff:0:0/96`. */
const public6 = new BlockList();
public6.addSubnet('2000::', 3, 'ipv6');
const special6 = new BlockList();
for (const [network, prefix] of [
  ['2001::', 23],
  ['2001:db8::', 32],
  // An address of this group contains an IPv4 address.
  ['2002::', 16],
  ['3fff::', 20],
] as const) {
  special6.addSubnet(network, prefix, 'ipv6');
}

export function isPublicAddress(address: string): boolean {
  const version = isIP(address);
  if (version === 4) return !special4.check(address, 'ipv4');
  return version === 6 && public6.check(address, 'ipv6') && !special6.check(address, 'ipv6');
}
