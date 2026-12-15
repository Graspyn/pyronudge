import { describe, expect, it } from 'vitest';
import { styledPrompt } from '../src/imagegen';
import { findNames } from '../../../scripts/lib/name-guard.mjs';

describe('styled prompt', () => {
  it('leaves a reference prompt alone and asks for greyscale on black for a texture', () => {
    expect(styledPrompt('  a slash arc ', 'reference')).toBe('a slash arc');
    const tex = styledPrompt('a slash arc', 'texture');
    expect(tex).toContain('GREYSCALE');
    expect(tex).toContain('#000000');
    expect(styledPrompt('a burst', 'keyframe')).toContain('One frame');
  });

  it('names no other product', () => {
    for (const use of ['reference', 'texture', 'keyframe'] as const) {
      expect(findNames(styledPrompt('x', use))).toEqual([]);
      expect(styledPrompt('x', use)).not.toMatch(/arcane \(|riot/i);
    }
  });
});
