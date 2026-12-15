// When the connected MCP client is working on another effect than the one open here (it made a new one, or picked
// another), the studio follows it there while this tab has nothing unsaved and the client is working; with unsaved
// work it only says so over the preview and offers to open it. Either way its work is never out of sight.

import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { McpStatus } from '@fx/shared';
import { Link, useNavigate } from 'react-router';
import { api } from '../../api';
import css from '../Studio.module.css';

/** Tools that make or change an effect: only these count as "working on" it (reads and waits never move the studio). */
const MAKING = new Set([
  'update_effect_layers', 'save_effect_version', 'compose_effect', 'use_exemplar', 'remix_effect', 'apply_style_pack',
  'apply_recipe', 'set_stage', 'finish_effect', 'duplicate_effect', 'retarget_effect', 'set_sounds', 'auto_sound',
  'set_layer_texture',
]);

export function ElsewhereNote({ status, effectId, dirty }: { status: McpStatus | null; effectId: string; dirty: boolean }) {
  const p = status?.primary;
  const making = p?.lastTool ? MAKING.has(p.lastTool) : false;
  const other = p && making && (status.state === 'working' || status.state === 'connected') && p.effectId && p.effectId !== effectId ? p.effectId : null;
  const effect = useQuery({ queryKey: ['effect', other], queryFn: () => api.effect(other!), enabled: other !== null, retry: false, staleTime: 30_000 });
  const navigate = useNavigate();
  // only calls made after this page opened pull it along: going back to an effect by hand is never undone
  const [openedAt] = useState(() => Date.now());
  const fresh = p?.lastCallAt ? Date.parse(p.lastCallAt) > openedAt : false;
  const follow = !dirty && fresh && status?.state === 'working' && effect.data ? effect.data : null;
  useEffect(() => {
    if (follow) void navigate(`/p/${follow.projectId}/e/${follow.id}`);
  }, [follow, navigate]);
  if (!other || !p || !effect.data) return null;
  return (
    <div className={css.playerNote} role="status" data-testid="mcp-elsewhere">
      {p.name} is working on <strong>{effect.data.name}</strong>, not this effect.{' '}
      <Link to={`/p/${effect.data.projectId}/e/${effect.data.id}`} data-testid="mcp-elsewhere-open">
        Open it
      </Link>
    </div>
  );
}
