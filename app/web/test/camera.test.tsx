import { renderToString } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { CAMERA_LIMITS, clampCamera, DEFAULT_CAMERA, GAME_DISTANCE, viewOf } from '../src/studio/camera';
import { CameraControls } from '../src/studio/CameraControls';
import { clampLayout, DEFAULT_LAYOUT, MAX_CAMERAS, putCamera } from '../src/studio/layout';
import { MockPlayer } from '../src/studio/player';

const win = { width: 1440, height: 900 };
const top = { ...DEFAULT_CAMERA, pitch: 89 };

describe('camera state', () => {
  it('clamps to the limits and keeps missing fields', () => {
    const c = clampCamera({ pitch: 120, distance: 0.1, target: [99, -3, 2] });
    expect(c).toEqual({ yaw: 0, pitch: 89, distance: 1.5, target: [18, 0, 2] });
    expect(clampCamera({ yaw: 270 }).yaw).toBe(-90);
    expect(clampCamera('x')).toEqual(DEFAULT_CAMERA);
  });

  it('allows zooming out to four times the game distance and still loads an old stored camera', () => {
    expect(CAMERA_LIMITS.distance.max).toBe(GAME_DISTANCE * 4);
    expect(clampCamera({ distance: 500 }).distance).toBe(160);
    expect(clampCamera({ distance: 120 }).distance).toBe(120);
    expect(clampCamera({ distance: 40 }).distance).toBe(40); // stored before the new limit
    expect(clampCamera({ distance: 0.1 }).distance).toBe(1.5);
  });

  it('fit keeps the camera on this side (the player frames the stage) and is not a named view', () => {
    const p = new MockPlayer();
    p.setView('fit');
    expect(p.getCamera()).toEqual(DEFAULT_CAMERA);
    expect(p.calls.at(-1)).toEqual({ fn: 'setView', view: 'fit' });
    expect(viewOf(DEFAULT_CAMERA)).toBe('game');
  });

  it('names the view by yaw and pitch only', () => {
    expect(viewOf(DEFAULT_CAMERA)).toBe('game');
    expect(viewOf({ ...top, distance: 5 })).toBe('top');
    expect(viewOf({ yaw: -270, pitch: 0, distance: 9, target: [1, 1, 1] })).toBe('side');
    expect(viewOf({ ...DEFAULT_CAMERA, yaw: 30 })).toBeNull();
  });
});

describe('stored camera', () => {
  it('is kept per effect, dropped at the game view, capped', () => {
    let cams = putCamera({}, 'a', top);
    expect(cams).toEqual({ a: top });
    cams = putCamera(cams, 'b', { ...top, yaw: 45 });
    cams = putCamera(cams, 'a', DEFAULT_CAMERA);
    expect(Object.keys(cams)).toEqual(['b']);
    let many = {};
    for (let i = 0; i < MAX_CAMERAS + 5; i++) many = putCamera(many, `e${i}`, top);
    expect(Object.keys(many)).toHaveLength(MAX_CAMERAS);
    expect(many).toHaveProperty(`e${MAX_CAMERAS + 4}`);
  });

  it('survives the layout round trip and sanitises broken values', () => {
    const l = clampLayout({ ...DEFAULT_LAYOUT, cameras: { a: top }, hintSeen: true }, win);
    expect(l.cameras).toEqual({ a: top });
    expect(l.hintSeen).toBe(true);
    expect(clampLayout({ cameras: { a: { pitch: 500 }, b: 3 }, hintSeen: 'yes' }, win).cameras).toEqual({
      a: { ...DEFAULT_CAMERA, pitch: 89 },
    });
    expect(clampLayout({ cameras: 'x' }, win)).toEqual(DEFAULT_LAYOUT);
  });
});

describe('MockPlayer camera', () => {
  it('records calls, keeps the camera over loads, and tells user moves from calls', () => {
    const p = new MockPlayer();
    const seen: string[] = [];
    p.onCamera((c, s) => seen.push(`${s}:${c.pitch}`));
    p.setView('top');
    p.setCamera({ distance: 10 });
    expect(p.getCamera()).toEqual({ ...top, distance: 10 });
    p.load({ format: 'fxgraph', version: '0.1', length: 1, layers: [] });
    p.restart();
    p.seek(0.2);
    p.play();
    expect(p.getCamera().pitch).toBe(89);
    p.userMove({ yaw: 40 });
    p.resetCamera();
    expect(p.getCamera()).toEqual(DEFAULT_CAMERA);
    expect(seen).toEqual(['api:89', 'api:89', 'user:89', 'api:64']);
  });
});

describe('camera buttons', () => {
  it('mark the current view', () => {
    const p = new MockPlayer();
    p.setView('side');
    const html = renderToString(<CameraControls player={p} hintSeen={false} />);
    expect(html).toMatch(/aria-pressed="true"[^>]*>Side</);
    expect(html.match(/aria-pressed="true"/g)).toHaveLength(1);
    expect(html).toContain('>Fit<');
    expect(html).toContain('Reset');
    expect(html).toContain('Drag to turn, wheel to zoom, right-drag to move');
    p.userMove({ yaw: 33 });
    expect(renderToString(<CameraControls player={p} hintSeen />)).not.toContain('aria-pressed="true"');
  });
});

describe('effect camera', () => {
  it('is off by default, plays on request, and any free camera move turns it off', () => {
    const p = new MockPlayer();
    expect(p.getState().effectCamera).toBe(false);
    p.setEffectCamera(true);
    expect(p.getState().effectCamera).toBe(true);
    expect(p.calls.at(-1)).toEqual({ fn: 'setEffectCamera', on: true });
    p.setView('top');
    expect(p.getState().effectCamera).toBe(false);
    p.setEffectCamera(true);
    p.userMove({ yaw: 20 });
    expect(p.getState().effectCamera).toBe(false);
    p.setEffectCamera(true);
    p.resetCamera();
    expect(p.getState().effectCamera).toBe(false);
  });

  it('the button is off without a camera track or with an older player build, pressed while it plays', () => {
    const p = new MockPlayer();
    const off = renderToString(<CameraControls player={p} hintSeen />);
    expect(off).toMatch(/disabled=""[^>]*>Effect camera</);
    expect(off).toContain('This effect has no camera track');
    p.setEffectCamera(true);
    const on = renderToString(<CameraControls player={p} hintSeen hasTrack />);
    expect(on).toMatch(/aria-pressed="true"[^>]*>Effect camera</);
    expect(on.match(/aria-pressed="true"/g)).toHaveLength(1); // no named view while the effect camera plays
    const old = Object.assign(new MockPlayer(), { canEffectCamera: () => false });
    const html = renderToString(<CameraControls player={old} hintSeen hasTrack />);
    expect(html).toMatch(/disabled=""[^>]*>Effect camera</);
    expect(html).toContain('Needs a newer player build');
  });
});
