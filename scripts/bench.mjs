// The test bench of the effect agent (spec 42): npm run bench -- [--only name] [--model id] [--budget-usd 5] [--standin]
//   [--compare <older report.json>]. Writes bench/out/<date>/report.html and report.json.
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { parseArgs } from 'node:util';

if (existsSync('.env')) process.loadEnvFile('.env');

const { values } = parseArgs({
  options: {
    only: { type: 'string' },
    model: { type: 'string' },
    'budget-usd': { type: 'string', default: '5' },
    standin: { type: 'boolean', default: false },
    compare: { type: 'string' },
  },
});
const budget = Number(values['budget-usd']);
if (!Number.isFinite(budget) || budget < 0) {
  console.error('--budget-usd must be a number of dollars.');
  process.exit(1);
}
if (!values.standin && !(process.env.FX_ANTHROPIC_API_KEY || process.env.ANTHROPIC_API_KEY)) {
  console.error('The bench needs ANTHROPIC_API_KEY (or FX_ANTHROPIC_API_KEY), or --standin to run with the scripted stand-in model (free, not a quality measure).');
  process.exit(1);
}
if (values.compare && !existsSync(values.compare)) {
  console.error(`--compare: ${values.compare} does not exist.`);
  process.exit(1);
}

const { runBench, writeReportHtml } = await import('../app/api/src/agent/bench.ts');

const outDir = resolve('bench/out', new Date().toISOString().slice(0, 10));
const report = await runBench({
  outDir,
  standIn: values.standin,
  budgetUsd: budget,
  ...(values.only ? { only: values.only } : {}),
  ...(values.model ? { model: values.model } : {}),
  log: (l) => console.log(l),
});
const html = await writeReportHtml(report, outDir, values.compare ? resolve(values.compare) : undefined);
const t = report.totals;
console.log(`\n${t.finished} finished, ${t.failed} failed, ${t.skipped} skipped, $${t.costUsd.toFixed(4)}, average ${t.averageDurationS} s`);
console.log(`Report: ${html}`);
process.exit(t.failed ? 1 : 0);
