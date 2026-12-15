// The report of the MCP tuning runs (spec 70): bench/out/mcp-tuning/report.html, one static file in the bench
// report's look (pictures embedded, no external request). Reads what the runs wrote next to it:
//   briefs.json  { "<brief>": { projectId, effectId } }                   (scripts/mcp-tuning-setup.mjs)
//   rounds.json  { "<brief>": { "<round>": { version, rules, grade, notes, metrics, sheet, note, tools } } }
//   picks.json   { "<brief>": { round, why } }                            the round the worker would ship
//   costs.json   { capEur, paidGeneration: { eur, usd, calls }, note }
//   judge.json   optional: { "<brief>": { "<round>": { quality, match } } } when a trained judge scored the rounds
//   verdicts.json optional: { "<brief>": { closer: yes|slightly|same|no, line } } a look at the stage rows against the reference
//   node scripts/mcp-tuning-report.mjs [--dir bench/out/mcp-tuning]
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import sharp from 'sharp';

const { values } = parseArgs({ options: { dir: { type: 'string', default: 'bench/out/mcp-tuning' } } });
const dir = resolve(values.dir);
const read = (f, fallback) => (existsSync(join(dir, f)) ? JSON.parse(readFileSync(join(dir, f), 'utf8')) : fallback);
const rounds = read('rounds.json', {});
const picks = read('picks.json', {});
const costs = read('costs.json', { capEur: 5, paidGeneration: { eur: 0, usd: 0, calls: [] }, note: '' });
const judge = read('judge.json', null);
const verdicts = read('verdicts.json', {});
const briefsDir = resolve('bench/briefs');

const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const median = (xs) => {
  const s = xs.filter((x) => typeof x === 'number').sort((a, b) => a - b);
  if (!s.length) return null;
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : Math.round(((s[m - 1] + s[m]) / 2) * 10) / 10;
};
async function picture(file, width) {
  if (!file || !existsSync(file)) return null;
  const buf = await sharp(file).resize({ width, withoutEnlargement: true }).jpeg({ quality: 82 }).toBuffer();
  return `data:image/jpeg;base64,${buf.toString('base64')}`;
}
/** The stage row of a contact sheet: its bottom third (dark plate, bright plate, stage). */
async function stageRow(file, width) {
  if (!file || !existsSync(file)) return null;
  const { height, width: w } = await sharp(file).metadata();
  const top = Math.round((height * 2) / 3);
  const buf = await sharp(file).extract({ left: 0, top, width: w, height: height - top }).resize({ width, withoutEnlargement: true }).jpeg({ quality: 82 }).toBuffer();
  return `data:image/jpeg;base64,${buf.toString('base64')}`;
}
const fig = (src, caption, cls) =>
  src ? `<figure class="${cls}"><img src="${src}" alt="${esc(caption)}"><figcaption>${esc(caption)}</figcaption></figure>` : `<div class="empty">${esc(caption)}: none</div>`;

const names = Object.keys(rounds).sort();
const first = names.map((b) => rounds[b]['1']?.rules);
const picked = names.map((b) => rounds[b][String(picks[b]?.round ?? 1)]?.rules);
const best = names.map((b) => Math.max(...Object.values(rounds[b]).map((r) => r.rules ?? 0)));
const judgeMedian = (pick) =>
  judge ? median(names.map((b) => judge[b]?.[String(pick(b))]?.quality?.score)) : null;

let blocks = '';
for (const b of names) {
  const rs = rounds[b];
  const nums = Object.keys(rs).map(Number).sort((x, y) => x - y);
  const pick = picks[b]?.round ?? nums[nums.length - 1];
  const brief = JSON.parse(readFileSync(join(briefsDir, b, 'brief.json'), 'utf8'));
  const video = (brief.runtimeFiles ?? []).find((f) => f.preview)?.preview;
  const ref = await picture(join(briefsDir, b, 'key.png'), 240);
  const vid = video ? await picture(video, 960) : null;
  const firstSheet = await picture(join(dir, rs['1']?.sheet ?? ''), 960);
  const bestSheet = await picture(join(dir, rs[String(pick)]?.sheet ?? ''), 960);
  const v = verdicts[b];
  const firstStage = v ? await stageRow(join(dir, rs['1']?.sheet ?? ''), 960) : null;
  const bestStage = v ? await stageRow(join(dir, rs[String(pick)]?.sheet ?? ''), 960) : null;
  const look = v
    ? `<h3>Stage rows against the reference</h3><div class="pics">${fig(ref, 'reference', 'ref')}<div>${fig(firstStage, 'round 1: stage row', 'sheet')}${fig(bestStage, `round ${pick}: stage row`, 'sheet')}</div></div>` +
      `<p><span class="verdict ${esc(v.closer)}">${esc(v.closer === 'yes' ? 'closer' : v.closer === 'slightly' ? 'slightly closer' : v.closer === 'same' ? 'about the same' : 'not closer')}</span> ${esc(v.line)}</p>`
    : '';
  const rows = nums
    .map((n) => {
      const r = rs[String(n)];
      const j = judge?.[b]?.[String(n)];
      const js = j ? `${j.quality?.score?.toFixed(2) ?? '–'} / ${j.match?.score?.toFixed(2) ?? '–'}` : '–';
      return (
        `<tr${n === pick ? ' class="pick"' : ''}><td>${n}${n === pick ? ' ★' : ''}</td><td>v${r.version}</td><td><b>${r.rules ?? '–'}</b> ${esc(r.grade ?? '')}</td>` +
        `<td>${js}</td><td>${esc(r.note)}</td><td class="dim">${esc((r.notes ?? []).join('; '))}</td></tr>`
      );
    })
    .join('');
  blocks +=
    `<section class="brief"><div class="head"><h2>${esc(b)}</h2><span class="pill">first ${rs['1']?.rules ?? '–'} → picked ${rs[String(pick)]?.rules ?? '–'} (round ${pick})</span></div>` +
    `<p class="dim">${esc(brief.description)}</p>` +
    `<div class="pics">${fig(ref, 'reference (key.png)', 'ref')}${vid ? fig(vid, 'reference video frames', 'sheet') : ''}</div>` +
    `<div class="pics">${fig(firstSheet, 'round 1: first (catalogue base)', 'sheet')}${fig(bestSheet, `round ${pick}: picked`, 'sheet')}</div>` +
    look +
    `<p><b>Why this round:</b> ${esc(picks[b]?.why ?? '')}</p>` +
    `<table><tr><th>Round</th><th>Version</th><th>Rules</th><th>Judge q / m</th><th>What changed</th><th>Rule scorer's notes</th></tr>${rows}</table></section>`;
}

const CSS = `
:root{--bg:#141517;--panel:#1b1d20;--raised:#23262a;--line:#2b2e33;--text:#e7e5e0;--text-dim:#9a9a96;--accent:#e9a23b;--good:#8fd3a8;--warn:#e9c46a;--stage:#0c0d0f;
--font-sans:'IBM Plex Sans',system-ui,sans-serif;--font-mono:'IBM Plex Mono',ui-monospace,monospace;--radius:3px}
*{box-sizing:border-box}body{margin:0 auto;background:var(--bg);color:var(--text);font:13px/1.5 var(--font-sans);padding:24px;max-width:1280px}
h1{font-size:18px;margin:0 0 4px}h2{font-size:14px;margin:0}.dim{color:var(--text-dim)}
.totals{display:flex;gap:12px;flex-wrap:wrap;margin:16px 0}.tot{background:var(--panel);border:1px solid var(--line);border-radius:var(--radius);padding:8px 14px}
.tot b{display:block;font:600 18px var(--font-mono)}
.verdict{font:11px var(--font-mono);padding:1px 8px;border-radius:99px;border:1px solid var(--line);margin-right:6px}
.verdict.yes{border-color:var(--good);color:var(--good)}.verdict.slightly,.verdict.same{border-color:var(--warn);color:var(--warn)}.verdict.no{border-color:#e07a6a;color:#e07a6a}
h3{font-size:12px;margin:12px 0 0;color:var(--text-dim);font-weight:500}
.banner{background:var(--raised);border:1px solid var(--warn);color:var(--warn);border-radius:var(--radius);padding:8px 12px;margin:12px 0}
.brief{background:var(--panel);border:1px solid var(--line);border-radius:var(--radius);padding:14px;margin:14px 0}
.head{display:flex;gap:12px;align-items:baseline;justify-content:space-between}
.pill{font:11px var(--font-mono);padding:1px 8px;border-radius:99px;border:1px solid var(--good);color:var(--good)}
.pics{display:flex;gap:12px;flex-wrap:wrap;margin:10px 0;align-items:flex-start}
figure{margin:0;max-width:100%}figure img{display:block;background:var(--stage);border:1px solid var(--line);border-radius:var(--radius);max-width:100%;height:auto}
figcaption{font-size:11px;color:var(--text-dim);margin-top:2px}.ref img{max-height:200px}
.empty{background:var(--stage);border:1px dashed var(--line);color:var(--text-dim);padding:40px 16px;font-size:11px;border-radius:var(--radius)}
table{border-collapse:collapse;width:100%;margin-top:8px;font-size:12px}th,td{border-top:1px solid var(--line);padding:4px 6px;text-align:left;vertical-align:top}
th{color:var(--text-dim);font-weight:500}tr.pick td{background:var(--raised)}td b{font-family:var(--font-mono)}
`;

const paid = costs.paidGeneration ?? { eur: 0, calls: [] };
const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>MCP tuning runs</title><style>${CSS}</style></head><body>
<h1>Effect AI tuned over MCP (spec 70)</h1>
<p class="dim">Every effect below was made only through the app's MCP tools (scripts/mcp-call.mjs), by an outside agent on the plan, not with the API key. Rounds: 1 is the catalogue base an agent gets with one compose_effect; later rounds are the worker's changes after looking at render_frames.</p>
<div class="totals">
<div class="tot"><b>${names.length}</b>briefs finished</div>
<div class="tot"><b>${median(first) ?? '–'}</b>median rule score, round 1</div>
<div class="tot"><b>${median(picked) ?? '–'}</b>median rule score, picked round</div>
<div class="tot"><b>${median(best) ?? '–'}</b>median rule score, best round by the scorer</div>
<div class="tot"><b>${judge ? `${judgeMedian(() => 1)} → ${judgeMedian((b) => picks[b]?.round ?? 1)}` : '–'}</b>median judge quality, first → picked</div>
${Object.keys(verdicts).length ? `<div class="tot"><b>${['yes', 'slightly', 'same', 'no'].map((k) => Object.values(verdicts).filter((x) => x.closer === k).length).join(' / ')}</b>closer / slightly / same / not closer (by eye)</div>` : ''}
<div class="tot"><b>€${Number(paid.eur ?? 0).toFixed(2)}</b>paid generation (cap €${costs.capEur})</div>
</div>
${judge ? '' : '<div class="banner">No trained judge model on the server these runs used (score_render answered available: false), so the judge columns are empty. Rounds were compared with the rule scorer and by looking at the three rows of render_frames.</div>'}
<p class="dim">${esc(costs.note)}</p>
${blocks}
</body></html>`;
writeFileSync(join(dir, 'report.html'), html);
console.log(`Report: ${join(dir, 'report.html')} (${Math.round(html.length / 1024)} KB)`);
