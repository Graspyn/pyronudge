// The judge model (spec 60) from the command line, against the same database as the API:
//   npm run judge -- status               the current version, the history of rounds and the signal counts
//   npm run judge -- train                a training round now (the promotion gate decides whether it scores)
//   npm run judge -- rollback [version]   makes a kept version current again (default: the promoted one before)
//   npm run judge -- calibrate            the bar (spec 92e) from the admins' picks between exemplars of one look
if ((await import('node:fs')).existsSync('.env')) process.loadEnvFile('.env');

const [cmd, arg] = process.argv.slice(2);
const { openDeps } = await import('../app/api/src/boot.ts');
const { createTools } = await import('../app/api/src/tools/index.ts');
const { createJudge } = await import('../app/api/src/judge/index.ts');

const { deps, devUser, close, judge: judgeOptions } = await openDeps();
const judge = createJudge(deps, createTools(deps), judgeOptions);
const line = (v) =>
  `v${v.version}${v.current ? ' (current)' : ''}: ${v.promoted ? 'promoted' : 'refused'}, held-out ${
    v.heldOutAccuracy === null ? 'n/a' : `${(v.heldOutAccuracy * 100).toFixed(1)} %`
  }, ${v.signals} signals, ${v.embedModel}. ${v.note}`;
let code = 0;
try {
  if (cmd === 'train') {
    console.log(line(await judge.train(null)));
  } else if (cmd === 'calibrate') {
    const out = await judge.calibrateBar(null);
    for (const line of out.report) console.log(line);
  } else if (cmd === 'rollback') {
    const version = arg === undefined ? undefined : Number(arg);
    if (version !== undefined && !Number.isInteger(version)) throw new Error('rollback takes a version number');
    console.log(`Now current: ${line(await judge.rollback(null, version === undefined ? {} : { version }))}`);
  } else if (cmd === 'status' || cmd === undefined) {
    const s = await judge.status({ ...devUser, email: judgeOptions.adminEmails[0] ?? devUser.email });
    console.log(`Embedder: ${s.embedder.name} (${s.embedder.note})`);
    console.log(`Renders: ${s.renders.done} embedded, ${s.renders.pending} waiting, ${s.renders.failed} failed`);
    for (const x of s.signals) console.log(`Signals ${x.style}: ${x.strong} strong, ${x.weak} weak`);
    console.log(`Held-out picks: ${s.heldOut}. Open to everyone: ${s.open ? 'yes' : 'not yet'}. Next round in ${s.untilNextRound} strong signals.`);
    for (const v of s.history) console.log(line(v));
    for (const b of s.bar?.looks ?? []) console.log(`Bar ${b.look}: ${b.picks} picks, north stars (${b.from}) ${b.northStars.join(', ')}`);
    if (s.history.length === 0) console.log('No model trained yet.');
  } else {
    console.error('Use: npm run judge -- status | train | calibrate | rollback [version]');
    code = 1;
  }
} catch (err) {
  console.error(err instanceof Error ? err.message : err);
  code = 1;
} finally {
  await close();
}
process.exit(code);
