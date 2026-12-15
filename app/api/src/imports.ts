// Pictures from outside (import_image): a file on the server's computer, or an https URL. The URL path is guarded
// against reaching the server's own network: only public addresses, checked at connect time (so a name that resolves
// to a private address is refused even when it changes between lookups), a size cap and a few redirects.

import { lookup as dnsLookup, type LookupAddress } from 'node:dns';
import { request as httpsRequest, type RequestOptions } from 'node:https';
import type { ClientRequest, IncomingMessage } from 'node:http';
import { BlockList, isIP, type LookupFunction } from 'node:net';
import { ApiError } from './errors';

/** Pictures can be up to 25 MB, as uploads. */
export const IMPORT_MAX_BYTES = 25 * 1024 * 1024;

const blocked = new BlockList();
for (const [net, bits] of [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12],
  ['192.0.0.0', 24], ['192.0.2.0', 24], ['192.88.99.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15],
  ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 4], ['240.0.0.0', 4],
] as const) {
  blocked.addSubnet(net, bits, 'ipv4');
}
for (const [net, bits] of [
  ['::', 128], ['::1', 128], ['64:ff9b::', 96], ['64:ff9b:1::', 48], ['100::', 64], ['2001::', 32], ['2001:db8::', 32],
  ['2002::', 16], ['fc00::', 7], ['fe80::', 10], ['fec0::', 10], ['ff00::', 8],
] as const) {
  blocked.addSubnet(net, bits, 'ipv6');
}

/** True for an address on the public internet; false for loopback, private, link-local, reserved and the like. */
export function isPublicAddress(ip: string): boolean {
  const family = isIP(ip);
  if (family === 4) return !blocked.check(ip, 'ipv4');
  if (family !== 6) return false;
  const lower = ip.toLowerCase();
  // IPv4 written as IPv6 (::ffff:10.0.0.1, ::ffff:a00:1): judged as the IPv4 address
  const mapped = /^(?:0*:)*:?ffff:(.+)$/.exec(lower)?.[1] ?? /^::(\d+\.\d+\.\d+\.\d+)$/.exec(lower)?.[1];
  if (mapped !== undefined) {
    if (isIP(mapped) === 4) return isPublicAddress(mapped);
    const m = /^([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(mapped);
    if (!m) return false;
    const n = (parseInt(m[1]!, 16) << 16) | parseInt(m[2]!, 16);
    return isPublicAddress([n >>> 24, (n >>> 16) & 255, (n >>> 8) & 255, n & 255].join('.'));
  }
  return !blocked.check(lower, 'ipv6');
}

const refused = (message: string) => new ApiError(400, 'url_refused', message);

export type FetchImageOptions = {
  maxBytes?: number;
  timeoutMs?: number;
  maxRedirects?: number;
  /** Tests: another transport (node:http) and address rule; the protocols it may use. */
  request?: (url: URL, opts: RequestOptions, cb: (res: IncomingMessage) => void) => ClientRequest;
  allowAddress?: (ip: string) => boolean;
  protocols?: string[];
  /** Tests: another name lookup. */
  lookup?: typeof dnsLookup;
};

export type FetchedImage = { bytes: Buffer; fileName: string };

/** The file name a URL's path ends in, or "picture". */
export function urlFileName(url: URL): string {
  const last = decodeURIComponent(url.pathname.split('/').filter(Boolean).pop() ?? '').replace(/[^\w.-]+/g, '-');
  return last.slice(0, 120) || 'picture';
}

/**
 * Downloads a picture from an https URL. Refuses other protocols, user names in the URL, and any host whose
 * address is not public (also after redirects, also when a name resolves to several addresses and one of them is
 * private). The body is cut at `maxBytes`.
 */
export async function fetchImageUrl(raw: string, opts: FetchImageOptions = {}): Promise<FetchedImage> {
  const maxBytes = opts.maxBytes ?? IMPORT_MAX_BYTES;
  const timeoutMs = opts.timeoutMs ?? 20_000;
  const maxRedirects = opts.maxRedirects ?? 3;
  const protocols = opts.protocols ?? ['https:'];
  const allow = opts.allowAddress ?? isPublicAddress;
  const doLookup = opts.lookup ?? dnsLookup;
  const send = opts.request ?? ((u, o, cb) => httpsRequest(u, o, cb));

  // every address the name resolves to must be allowed; the connection then uses one of them
  const guardedLookup: LookupFunction = (host, options, cb) => {
    doLookup(host, { ...options, all: true }, (err, addresses) => {
      if (err) return cb(err, '', 4);
      const list = addresses as unknown as LookupAddress[];
      const bad = list.find((a) => !allow(a.address));
      if (bad || list.length === 0) {
        const e = refused(`${host} is not a public address. Only pictures on the public internet can be imported by URL.`);
        return cb(e as unknown as NodeJS.ErrnoException, '', 4);
      }
      if ((options as { all?: boolean }).all) return (cb as unknown as (e: null, a: LookupAddress[]) => void)(null, list);
      cb(null, list[0]!.address, list[0]!.family);
    });
  };

  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw refused('url is not a valid URL.');
  }
  for (let hop = 0; ; hop++) {
    if (!protocols.includes(url.protocol)) throw refused('Only https URLs can be imported.');
    if (url.username || url.password) throw refused('URLs with a user name or password are not imported.');
    const host = url.hostname.replace(/^\[|\]$/g, '');
    if (isIP(host) && !allow(host)) {
      throw refused(`${host} is not a public address. Only pictures on the public internet can be imported by URL.`);
    }
    const res = await new Promise<IncomingMessage>((resolve, reject) => {
      const req = send(url, { method: 'GET', lookup: guardedLookup, timeout: timeoutMs, headers: { accept: 'image/*' } }, resolve);
      req.on('timeout', () => req.destroy(new ApiError(504, 'url_timeout', 'The picture did not arrive in time.')));
      req.on('error', (err) => reject(err instanceof ApiError ? err : new ApiError(502, 'url_failed', `The picture could not be fetched (${(err as NodeJS.ErrnoException).code ?? 'network error'}).`)));
      req.end();
    });
    const status = res.statusCode ?? 0;
    if ([301, 302, 303, 307, 308].includes(status) && res.headers.location) {
      res.resume();
      if (hop >= maxRedirects) throw refused(`The URL redirects more than ${maxRedirects} times.`);
      url = new URL(res.headers.location, url);
      continue;
    }
    if (status !== 200) {
      res.resume();
      throw new ApiError(502, 'url_failed', `The URL answered ${status}, not a picture.`);
    }
    const declared = Number(res.headers['content-length'] ?? 0);
    if (declared > maxBytes) {
      res.destroy();
      throw new ApiError(413, 'file_too_large', `The picture is larger than ${Math.round(maxBytes / 1024 / 1024)} MB.`);
    }
    const chunks: Buffer[] = [];
    let size = 0;
    for await (const chunk of res) {
      size += (chunk as Buffer).length;
      if (size > maxBytes) {
        res.destroy();
        throw new ApiError(413, 'file_too_large', `The picture is larger than ${Math.round(maxBytes / 1024 / 1024)} MB.`);
      }
      chunks.push(chunk as Buffer);
    }
    return { bytes: Buffer.concat(chunks), fileName: urlFileName(url) };
  }
}
