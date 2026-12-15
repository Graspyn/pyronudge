// Reading the applied knowledge pack (spec 94c): small, cached by file time, and free of the heavier aggregation code
// so the tools, the agent and the MCP server can import it.

import { existsSync, readFileSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { knowledgeLesson, knowledgeStats, type KnowledgeLesson, type KnowledgeStats } from '@fx/shared';
import { emptyStats } from './learn';
import { DEFAULT_KNOWLEDGE_REPO_DIR } from './pack';

/** The pack applied on this install: DATA_DIR/knowledge/current. */
export const currentDir = (knowledgeDir: string) => join(knowledgeDir, 'current');

/** Where the pack's bar calibration sits for a judge bar file (DATA_DIR/judge/bar.json -> DATA_DIR/knowledge/current/bar.json). */
export const packBarFileFor = (judgeBarFile: string) => join(dirname(dirname(judgeBarFile)), 'knowledge', 'current', 'bar.json');

/** A JSON file read again only when it changed (by mtime); null when missing or broken. */
const cache = new Map<string, { mtime: number; value: unknown }>();
export function readJsonCached<T>(file: string, check: (v: unknown) => T | null): T | null {
  if (!existsSync(file)) return null;
  const mtime = statSync(file).mtimeMs;
  const hit = cache.get(file);
  if (hit && hit.mtime === mtime) return hit.value as T | null;
  let value: T | null = null;
  try {
    value = check(JSON.parse(readFileSync(file, 'utf8')));
  } catch {
    value = null;
  }
  cache.set(file, { mtime, value });
  return value;
}

/** What people keep (stats.json): the applied pack's, else the repository's knowledge/stats.json, else empty. */
export function readStats(knowledgeDir?: string | null, repoDir: string = DEFAULT_KNOWLEDGE_REPO_DIR): KnowledgeStats {
  const parse = (v: unknown) => knowledgeStats.safeParse(v).data ?? null;
  return (
    (knowledgeDir ? readJsonCached(join(currentDir(knowledgeDir), 'stats.json'), parse) : null) ??
    readJsonCached(join(repoDir, 'stats.json'), parse) ??
    emptyStats()
  );
}

/** The lessons from people's fixes (lessons.json): the applied pack's, else the repository's, else none. */
export function readLessons(knowledgeDir?: string | null, repoDir: string = DEFAULT_KNOWLEDGE_REPO_DIR): KnowledgeLesson[] {
  const parse = (v: unknown) => (Array.isArray(v) ? v.map((x) => knowledgeLesson.safeParse(x).data).filter((x): x is KnowledgeLesson => !!x) : null);
  return (knowledgeDir ? readJsonCached(join(currentDir(knowledgeDir), 'lessons.json'), parse) : null) ?? readJsonCached(join(repoDir, 'lessons.json'), parse) ?? [];
}

/** The lessons as a playbook part, or '' without any. */
export function lessonsText(lessons: KnowledgeLesson[], max = 12): string {
  if (!lessons.length) return '';
  const top = [...lessons].sort((a, b) => b.fixes - a.fixes || a.id.localeCompare(b.id)).slice(0, max);
  return [
    '# What people\'s fixes taught',
    '',
    'Fixes many people made for the same shortfall, counted across installs by the nightly aggregator (data, not rules: check with check_bar).',
    '',
    ...top.map((l) => `- ${l.text}`),
  ].join('\n');
}

/** The exemplars a pack added: DATA_DIR/knowledge/current/exemplars (loadExemplars reads it like effects/exemplars). */
export const packExemplarsDir = (knowledgeDir: string) => join(currentDir(knowledgeDir), 'exemplars');

