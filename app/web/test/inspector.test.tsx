import { parseGraph, type FxGraph } from '@fx/shared';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { renderToString } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { layerName, paramsOf } from '../src/studio/graph';
import { Inspector } from '../src/studio/Inspector';
import { MockPlayer } from '../src/studio/player';

const dir = join(import.meta.dirname, '../../../effects/stylized-mobile');
const files = readdirSync(dir).filter((f) => f.endsWith('.fx.json'));

describe('inspector over every graph in effects/stylized-mobile', () => {
  it('finds the 115 graphs', () => {
    expect(files).toHaveLength(115);
  });

  it('renders every layer with a control per parameter and no unknown-parameter fallback', () => {
    const player = new MockPlayer();
    let layers = 0;
    for (const f of files) {
      const parsed = parseGraph(JSON.parse(readFileSync(join(dir, f), 'utf8')));
      expect(parsed.ok, f).toBe(true);
      const graph = (parsed as { graph: FxGraph }).graph;
      player.load(graph);
      for (const layer of graph.layers) {
        const html = renderToString(
          <Inspector
            layer={layer}
            layerTitle={layerName(layer)}
            readOnly={false}
            onChange={() => {}}
            onCommit={() => {}}
            defaultAllOpen
          />,
        );
        expect(html, `${f}: ${layer.type}`).not.toContain('unknown-params');
        expect(html).not.toContain('Unknown parameter');
        const rows = html.match(/data-param="/g)?.length ?? 0;
        expect(rows, `${f}: ${layer.type}`).toBe(paramsOf(layer.type).length);
        layers++;
      }
    }
    expect(player.loads).toBe(115);
    expect(layers).toBeGreaterThan(500);
  });

  it('shows the fallback for a key the schema does not know', () => {
    const html = renderToString(
      <Inspector
        layer={{ type: 'sprite', size_tooo: 2 }}
        layerTitle="x"
        readOnly={false}
        onChange={() => {}}
        onCommit={() => {}}
      />,
    );
    expect(html).toContain('unknown-params');
  });
});
