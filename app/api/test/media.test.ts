import { describe, expect, it } from 'vitest';
import { sniffType } from '../src/media';
import { parseRange } from '../src/tools/assets';
import { fixture } from './helpers';

describe('sniffType', () => {
  it.each([
    ['flare.png', 'image/png'],
    ['flare.jpg', 'image/jpeg'],
    ['flare.webp', 'image/webp'],
    ['clip.mp4', 'video/mp4'],
    ['clip.webm', 'video/webm'],
    ['clip.mov', 'video/quicktime'],
  ])('reads %s as %s', async (file, mime) => {
    expect(sniffType((await fixture(file)).subarray(0, 4096))).toBe(mime);
  });

  it('refuses other files whatever their name', () => {
    const b = (s: string) => Buffer.from(s, 'latin1');
    expect(sniffType(b('MZ\x90\x00\x03\x00\x00\x00\x04\x00'))).toBeNull(); // Windows program
    expect(sniffType(b('GIF89a\x01\x00\x01\x00'))).toBeNull();
    expect(sniffType(b('%PDF-1.7\n'))).toBeNull();
    expect(sniffType(b('<svg xmlns="http://www.w3.org/2000/svg"/>'))).toBeNull();
    expect(sniffType(b('\x00\x00\x00\x18ftypheic\x00\x00\x00\x00'))).toBeNull(); // HEIC picture
    expect(sniffType(b('\x00\x00\x00\x18ftypM4A \x00\x00\x00\x00'))).toBeNull(); // audio
    expect(sniffType(b('\x1aE\xdf\xa3\x9fB\x86\x81\x01B\x82\x88matroska'))).toBeNull(); // .mkv
    expect(sniffType(Buffer.alloc(0))).toBeNull();
  });

  it('reads FBX characters, binary and text', () => {
    expect(sniffType(Buffer.from('Kaydara FBX Binary  \x00\x1a\x00', 'latin1'))).toBe('model/fbx');
    expect(sniffType(Buffer.from('; FBX 7.4.0 project file\n', 'latin1'))).toBe('model/fbx');
  });

  it('reads MP3 sounds (generated sound effects)', () => {
    expect(sniffType(Buffer.from('ID3\x04\x00\x00', 'latin1'))).toBe('audio/mpeg');
    expect(sniffType(Buffer.from([0xff, 0xfb, 0x90, 0x64]))).toBe('audio/mpeg');
  });
});

describe('parseRange', () => {
  it('reads single byte ranges', () => {
    expect(parseRange(undefined, 100)).toBeNull();
    expect(parseRange('bytes=0-9', 100)).toEqual({ start: 0, end: 9 });
    expect(parseRange('bytes=90-', 100)).toEqual({ start: 90, end: 99 });
    expect(parseRange('bytes=-10', 100)).toEqual({ start: 90, end: 99 });
    expect(parseRange('bytes=50-500', 100)).toEqual({ start: 50, end: 99 });
    expect(parseRange('bytes=100-', 100)).toBe('unsatisfiable');
    expect(parseRange('bytes=0-1,5-6', 100)).toBeNull();
    expect(parseRange('items=0-1', 100)).toBeNull();
  });
});
