import { checkGlb, mapBones, REFUSED_EXTENSIONS } from '@fx/shared';
import { renderToString } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { CharacterFileHelp, UNPACKED_ON_UPLOAD } from '../src/characters/CharacterFileHelp';
import { SoundRows } from '../src/studio/SoundGroup';

const text = (html: string) => html.replace(/<[^>]+>/g, '').replace(/&quot;/g, '"').replace(/&#x27;/g, "'");

describe('character upload help', () => {
  const help = text(renderToString(<CharacterFileHelp open />));

  it('names the file type, the limits and every extension the upload refuses', () => {
    expect(help).toContain('.glb');
    expect(help).toContain('100 000 triangles');
    expect(help).toContain('40 MB');
    for (const [ext, words] of REFUSED_EXTENSIONS) {
      if (!UNPACKED_ON_UPLOAD.has(ext)) expect(help.toLowerCase()).toContain(words.toLowerCase());
    }
    expect(help).toContain('Draco and meshopt mesh compression and WebP or AVIF textures are fine');
  });

  it('every bone name it gives as an example is found by the automatic mapping', () => {
    const names = ['LeftHand', 'mixamorig:LeftHand', 'hand.L', 'hand_l'];
    for (const n of names) {
      expect(help).toContain(n);
      expect(mapBones([n], { [n]: '' }).mapping.hand_l, n).toBe(n);
    }
  });

  it('the refused list matches what the upload check says', () => {
    for (const [ext, words] of REFUSED_EXTENSIONS) {
      const json = new TextEncoder().encode(JSON.stringify({ asset: { version: '2.0' }, extensionsUsed: [ext] }).padEnd(64, ' '));
      const glb = new Uint8Array(20 + json.length);
      const v = new DataView(glb.buffer);
      v.setUint32(0, 0x46546c67, true);
      v.setUint32(4, 2, true);
      v.setUint32(8, glb.length, true);
      v.setUint32(12, json.length, true);
      v.setUint32(16, 0x4e4f534a, true);
      glb.set(json, 20);
      const r = checkGlb(glb);
      expect(r.ok).toBe(false);
      expect(!r.ok && r.errors.join(' ')).toContain(words);
    }
  });
});

describe('asking for a sound', () => {
  const rows = (onAsk?: () => void) =>
    renderToString(
      <SoundRows
        rows={[]}
        axis={1}
        selected={null}
        readOnly={false}
        peaks={() => null}
        onSelect={() => {}}
        onMove={() => {}}
        onCommit={() => {}}
        onDelete={() => {}}
        onToggleMute={() => {}}
        onInspect={() => {}}
        onAsk={onAsk}
      />,
    );

  it('shows the button in the Sound group when the AI box can take the request', () => {
    expect(rows(() => {})).toContain('Ask the AI for a sound');
  });

  it('leaves it out without the AI box', () => {
    expect(rows()).not.toContain('Ask the AI for a sound');
  });
});
