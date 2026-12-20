import { BlockList, isIP } from 'node:net';

/** "10.0.0.0/8", "203.0.113.7/32", "2001:db8::/32": an address and a prefix length, nothing else. */
export function isCidr(s: string): boolean {
  const [ip, prefix, ...rest] = s.split('/');
  if (rest.length || ip === undefined || prefix === undefined || !/^\d{1,3}$/.test(prefix)) return false;
  const family = isIP(ip);
  return family === 4 ? Number(prefix) <= 32 : family === 6 ? Number(prefix) <= 128 : false;
}

/** True when `ip` (as the trusted-proxy rule resolved it) lies inside one of the networks. An empty list allows nobody. */
export function ipAllowed(ip: string, cidrs: string[]): boolean {
  const family = isIP(ip);
  if (!family) return false;
  const list = new BlockList();
  for (const c of cidrs) {
    const [net, prefix] = c.split('/');
    const f = isIP(net!);
    if (f) list.addSubnet(net!, Number(prefix), f === 4 ? 'ipv4' : 'ipv6');
  }
  return list.check(ip, family === 4 ? 'ipv4' : 'ipv6');
}
