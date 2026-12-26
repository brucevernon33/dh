import { BlockList, isIP } from 'node:net';

/** An IPv6 socket shows an IPv4 address as `::ffff:203.0.113.7`. */
function normalise(address: string): string {
  const text = address.trim();
  return text.toLowerCase().startsWith('::ffff:') && isIP(text.slice(7)) === 4
    ? text.slice(7)
    : text;
}

const family = (address: string) => (isIP(address) === 6 ? 'ipv6' : 'ipv4');

function parseRange(range: string): { address: string; prefix: number } {
  const [address = '', bits = '', ...rest] = range.split('/');
  const version = isIP(address);
  const prefix = Number(bits);
  const isCorrect =
    version !== 0 &&
    rest.length === 0 &&
    /^\d+$/.test(bits) &&
    prefix <= (version === 6 ? 128 : 32);
  if (!isCorrect) throw new Error(`"${range}" is not an IP range such as 10.0.0.0/8.`);
  return { address, prefix };
}

/**
 * Finds the address of the client. It goes from the socket to the left of `X-Forwarded-For`,
 * and stops at the first address that is not a trusted proxy. A caller can write each value
 * to the left of that address, so the values there have no meaning.
 */
export function createClientIp(trustedProxies: string[]) {
  const trusted = new BlockList();
  for (const range of trustedProxies) {
    const { address, prefix } = parseRange(range);
    trusted.addSubnet(address, prefix, family(address));
  }

  return (socketAddress: string | undefined, forwardedFor: string | undefined): string | null => {
    if (!socketAddress) return null;
    let client = normalise(socketAddress);
    const hops = (forwardedFor ?? '').split(',').map(normalise);
    while (hops.length > 0 && isIP(client) !== 0 && trusted.check(client, family(client))) {
      const next = hops.pop() as string;
      if (isIP(next) === 0) break;
      client = next;
    }
    return client;
  };
}
