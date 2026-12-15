import { createServer, request as httpRequest, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { fetchImageUrl, isPublicAddress, urlFileName, type FetchImageOptions } from '../src/imports';

// import_image by URL (bring your own image model): only public https addresses, a size cap, few redirects.

describe('isPublicAddress', () => {
  it.each([
    ['8.8.8.8', true], ['151.101.1.140', true], ['2606:4700::1111', true],
    ['127.0.0.1', false], ['10.1.2.3', false], ['172.20.0.1', false], ['192.168.1.1', false], ['169.254.169.254', false],
    ['100.64.0.1', false], ['0.0.0.0', false], ['224.0.0.1', false], ['::1', false], ['::', false], ['fe80::1', false],
    ['fd00::1', false], ['::ffff:127.0.0.1', false], ['::ffff:7f00:1', false], ['::ffff:8.8.8.8', true], ['not-an-ip', false],
  ])('%s -> %s', (ip, ok) => expect(isPublicAddress(ip)).toBe(ok));
});

describe('fetchImageUrl refuses', () => {
  it.each([
    ['http://example.com/a.png', 'Only https'],
    ['ftp://example.com/a.png', 'Only https'],
    ['https://user:pw@example.com/a.png', 'user name'],
    ['https://127.0.0.1/a.png', 'not a public address'],
    ['https://[::1]/a.png', 'not a public address'],
    ['https://169.254.169.254/latest/meta-data', 'not a public address'],
    ['not a url', 'not a valid URL'],
  ])('%s', async (url, msg) => {
    await expect(fetchImageUrl(url)).rejects.toThrow(msg);
  });

  it('a name that resolves to a private address, without connecting', async () => {
    const lookup = ((_h: string, _o: unknown, cb: (e: null, a: { address: string; family: number }[]) => void) =>
      cb(null, [{ address: '93.184.216.34', family: 4 }, { address: '10.0.0.5', family: 4 }])) as never;
    await expect(fetchImageUrl('https://rebind.example/a.png', { lookup })).rejects.toThrow('not a public address');
  });

  it('localhost by name', async () => {
    await expect(fetchImageUrl('https://localhost/a.png')).rejects.toThrow('not a public address');
  });
});

describe('fetchImageUrl over a local stand-in server', () => {
  let server: Server;
  let base: string;
  const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(100, 1)]);
  beforeAll(async () => {
    server = createServer((req, res) => {
      if (req.url === '/hop') return res.writeHead(302, { location: '/pics/flare%20one.png' }).end();
      if (req.url === '/loop') return res.writeHead(302, { location: '/loop' }).end();
      if (req.url === '/big') return res.writeHead(200).end(Buffer.alloc(2000));
      if (req.url === '/missing') return res.writeHead(404).end();
      res.writeHead(200, { 'content-type': 'image/png' }).end(png);
    });
    await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  afterAll(() => new Promise<void>((done) => server.close(() => done())));
  const local: FetchImageOptions = { request: (u, o, cb) => httpRequest(u, o, cb), allowAddress: () => true, protocols: ['http:'] };

  it('follows a redirect and names the file after the last URL', async () => {
    const got = await fetchImageUrl(`${base}/hop`, local);
    expect(got.bytes.equals(png)).toBe(true);
    expect(got.fileName).toBe('flare-one.png');
  });
  it('stops after a few redirects, at the size cap and on errors', async () => {
    await expect(fetchImageUrl(`${base}/loop`, local)).rejects.toThrow('redirects more than 3');
    await expect(fetchImageUrl(`${base}/big`, { ...local, maxBytes: 1000 })).rejects.toThrow('larger than');
    await expect(fetchImageUrl(`${base}/missing`, local)).rejects.toThrow('answered 404');
  });
  it('the address rule also holds for the stand-in transport', async () => {
    await expect(fetchImageUrl(`${base}/x.png`, { ...local, allowAddress: undefined })).rejects.toThrow('not a public address');
  });
});

it('urlFileName', () => {
  expect(urlFileName(new URL('https://a.example/x/y/fire_01.webp?sig=1'))).toBe('fire_01.webp');
  expect(urlFileName(new URL('https://a.example/'))).toBe('picture');
});
