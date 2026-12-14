// IP-literal safety classification shared by webhook registration
// (lib/partner.ts) and the webhook sender (lib/webhook-sender.ts).
// Kept in its own module so registration and send-time checks use
// exactly the same predicate without a circular import.

function isPrivateOrReservedV4(a: number, b: number, c: number, d: number): boolean {
  if ([a, b, c, d].some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return true;
  return (
    a === 0 || // "this host" 0.0.0.0/8
    a === 10 || // private
    a === 127 || // loopback
    (a === 100 && b >= 64 && b <= 127) || // CGNAT 100.64/10
    (a === 169 && b === 254) || // link-local incl. cloud metadata
    (a === 172 && b >= 16 && b <= 31) || // private
    (a === 192 && b === 0 && c === 0) || // 192.0.0/24 special
    (a === 192 && b === 0 && c === 2) || // TEST-NET-1
    (a === 192 && b === 168) || // private
    (a === 198 && (b === 18 || b === 19)) || // benchmarking 198.18/15
    (a === 198 && b === 51 && c === 100) || // TEST-NET-2
    (a === 203 && b === 0 && c === 113) || // TEST-NET-3
    a >= 224 // multicast 224/4 + reserved 240/4 (incl. broadcast)
  );
}

/** Expand an IPv6 literal to its eight 16-bit groups, or null when
 *  unparseable. Handles :: compression and a trailing dotted-quad
 *  (::ffff:127.0.0.1). URL parsers normalise mapped addresses to
 *  hex (::ffff:7f00:1), so classification must work on groups, not
 *  on the dotted spelling. */
export function parseIpv6Groups(address: string): number[] | null {
  let addr = address.trim().toLowerCase().replace(/^\[|\]$/g, "");
  const zone = addr.indexOf("%");
  if (zone >= 0) addr = addr.slice(0, zone);
  if (!addr.includes(":")) return null;
  const dotted = /(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(addr);
  if (dotted) {
    const o = dotted.slice(1).map(Number);
    if (o.some((n) => n > 255)) return null;
    addr = addr.slice(0, dotted.index) +
      ((o[0] << 8) | o[1]).toString(16) + ":" + ((o[2] << 8) | o[3]).toString(16);
  }
  const halves = addr.split("::");
  if (halves.length > 2) return null;
  const parseSide = (s: string): number[] | null => {
    if (s === "") return [];
    const parts = s.split(":");
    const out: number[] = [];
    for (const p of parts) {
      if (!/^[0-9a-f]{1,4}$/.test(p)) return null;
      out.push(parseInt(p, 16));
    }
    return out;
  };
  const left = parseSide(halves[0]);
  if (left === null) return null;
  if (halves.length === 1) return left.length === 8 ? left : null;
  const right = parseSide(halves[1]);
  if (right === null || left.length + right.length > 7) return null;
  return [...left, ...Array(8 - left.length - right.length).fill(0), ...right];
}

const embeddedV4 = (g: number[], i: number) =>
  isPrivateOrReservedV4(g[i] >> 8, g[i] & 0xff, g[i + 1] >> 8, g[i + 1] & 0xff);

/** True when an IP literal is private, loopback, link-local,
 *  CGNAT, documentation, multicast, or otherwise reserved — never a
 *  legitimate public webhook destination. Handles IPv4, IPv6, and
 *  every IPv4-embedding IPv6 form: mapped ::ffff:0:0/96 (dotted or
 *  hex), compatible ::/96, NAT64 64:ff9b::/96 and 64:ff9b:1::/48,
 *  6to4 2002::/16, Teredo 2001::/32. Unparseable input is unsafe
 *  (fail closed). */
export function isPrivateOrReservedIp(address: string): boolean {
  const addr = address.trim().toLowerCase().replace(/^\[|\]$/g, "");
  const v4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(addr);
  if (v4) return isPrivateOrReservedV4(...(v4.slice(1).map(Number) as [number, number, number, number]));
  if (!addr.includes(":")) return true; // not an IP literal — fail closed
  const g = parseIpv6Groups(addr);
  if (!g) return true;
  const [g0, g1, g2, g3, g4, g5] = g;
  if (g.every((x) => x === 0)) return true; // unspecified ::
  if (g.slice(0, 7).every((x) => x === 0) && g[7] === 1) return true; // loopback ::1
  // IPv4-mapped ::ffff:a.b.c.d and IPv4-compatible ::a.b.c.d
  if (g0 === 0 && g1 === 0 && g2 === 0 && g3 === 0 && g4 === 0 && (g5 === 0xffff || g5 === 0)) {
    return embeddedV4(g, 6);
  }
  // NAT64 well-known 64:ff9b::/96 and local-use 64:ff9b:1::/48
  if (g0 === 0x0064 && g1 === 0xff9b && (g2 === 0 || g2 === 1)) return embeddedV4(g, 6);
  // 6to4 2002::/16 embeds the IPv4 in groups 1-2
  if (g0 === 0x2002) return embeddedV4(g, 1);
  // Teredo 2001:0000::/32 embeds server IPv4 in groups 2-3
  if (g0 === 0x2001 && g1 === 0) return embeddedV4(g, 2) || true; // Teredo itself is never a webhook target
  return (
    (g0 & 0xffc0) === 0xfe80 || // link-local fe80::/10
    (g0 & 0xfe00) === 0xfc00 || // unique-local fc00::/7
    (g0 & 0xff00) === 0xff00 || // multicast ff00::/8
    (g0 === 0x2001 && g1 === 0x0db8) || // documentation 2001:db8::/32
    (g0 === 0x0100 && (g1 & 0xffc0) === 0) || // discard-only 100::/64
    g0 === 0x5f00 // SRv6 SIDs 5f00::/16
  );
}

/** True for loopback hostnames/addresses in any notation. */
export function isLoopbackHost(host: string): boolean {
  const h = host.trim().toLowerCase().replace(/^\[|\]$/g, "");
  if (h === "localhost" || h.endsWith(".localhost")) return true;
  if (/^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(h)) return true;
  const g = parseIpv6Groups(h);
  if (!g) return false;
  if (g.slice(0, 7).every((x) => x === 0) && g[7] === 1) return true;
  // mapped/compatible loopback ::ffff:7f00:1, ::7f00:1
  return g[0] === 0 && g[1] === 0 && g[2] === 0 && g[3] === 0 && g[4] === 0 &&
    (g[5] === 0xffff || g[5] === 0) && (g[6] >> 8) === 127;
}
