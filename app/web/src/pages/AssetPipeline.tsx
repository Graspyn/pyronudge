// How the AI's textures and flipbooks are shown (studio, "Made for this effect"). Making them is the AI's job
// (spec 13): the app has no buttons for it.

import { useState } from 'react';
import { FLIPBOOK_KIND_LABELS, type Asset, type FlipbookKind } from '@fx/shared';
import { api } from '../api';
import ui from '../components/ui.module.css';
import css from './AssetPipeline.module.css';

/** A texture next to the picture it was made from, on a dark and on a bright plate. */
export function TexturePreview({ asset, source }: { asset: Asset; source: Asset | null }) {
  return (
    <div className={css.compare} data-testid="texture-compare">
      {source && (
        <figure>
          <div className={css.plate} data-plate="raw">
            <img src={api.assetFileUrl(source.id)} alt={`Source: ${source.fileName}`} />
          </div>
          <figcaption>Before</figcaption>
        </figure>
      )}
      <figure>
        <div className={css.plate} data-plate="dark">
          <img src={api.assetFileUrl(asset.id)} alt="Texture on a dark plate" />
        </div>
        <figcaption>Dark plate</figcaption>
      </figure>
      <figure>
        <div className={css.plate} data-plate="bright">
          <img src={api.assetFileUrl(asset.id)} alt="Texture on a bright plate" />
        </div>
        <figcaption>Bright plate</figcaption>
      </figure>
    </div>
  );
}

/** A flipbook plays as its animated preview; the sheet is one click away. */
export function FlipbookPreview({ asset }: { asset: Asset }) {
  const [sheet, setSheet] = useState(false);
  return (
    <div className={css.flipbook}>
      <div className={css.plate} data-plate="dark">
        {sheet || !asset.hasPreview ? (
          <img src={api.assetFileUrl(asset.id)} alt="Flipbook sheet" />
        ) : (
          <img src={api.assetPreviewUrl(asset.id)} alt="Flipbook playing" data-testid="flipbook-playing" />
        )}
      </div>
      {asset.hasPreview && (
        <button type="button" className={ui.button} onClick={() => setSheet(!sheet)}>
          {sheet ? 'Play' : 'Show sheet'}
        </button>
      )}
    </div>
  );
}

/** Facts about how a texture or flipbook was made, for the detail panel's list. */
export function madeFacts(asset: Asset): [string, string][] {
  const m = asset.meta;
  if (!m) return [];
  const out: [string, string][] = [];
  if (m.texture) {
    out.push(['Texture', `${m.texture.kind}, ${m.texture.bg} background`]);
    out.push(['Ramp range', `${m.texture.vlo.toFixed(2)} to ${m.texture.vhi.toFixed(2)}`]);
  }
  if (m.flipbook) {
    const fb = m.flipbook;
    if (fb.source === 'render3d') {
      out.push(['Flipbook', `3D render, ${fb.kind}, seed ${fb.seed ?? 1}${fb.ground ? ', ground sprite' : ''}`]);
    } else {
      const label = FLIPBOOK_KIND_LABELS[fb.kind as FlipbookKind] ?? fb.kind;
      out.push(['Flipbook', `${label}, ${fb.mode === 'sheet' ? 'drawn frames' : 'animated still'}`]);
    }
    out.push(['Cells', `${m.flipbook.frames} in ${m.flipbook.grid[0]} × ${m.flipbook.grid[1]}`]);
    const found = m.flipbook.notes?.grid_found;
    if (typeof found === 'string') out.push(['Grid found', found]);
  }
  return out;
}
