// npm run skill: writes the Claude Code skill .claude/skills/pyronudge/SKILL.md from the playbook the in-app effect
// agent works by (app/api/src/agent/prompt.ts, through app/mcp/src/playbook.ts). A test fails when it is out of date.
// --check only compares.
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { skillMarkdown } from '../app/mcp/src/playbook.ts';

const file = join(import.meta.dirname, '../.claude/skills/pyronudge/SKILL.md');
const want = skillMarkdown();
if (process.argv.includes('--check')) {
  const have = await readFile(file, 'utf8').catch(() => '');
  if (have !== want) {
    console.error('.claude/skills/pyronudge/SKILL.md is out of date: run npm run skill');
    process.exit(1);
  }
  console.log('The skill is up to date.');
} else {
  await writeFile(file, want);
  console.log(`Wrote .claude/skills/pyronudge/SKILL.md (${want.length} characters).`);
}
