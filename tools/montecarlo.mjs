// Runs the pile-up model over many random traffic patterns and writes
// web/data/montecarlo.json (used by the simulator's chart and in the writeup).
//   node tools/montecarlo.mjs [--trials 300]
import { writeFileSync } from 'node:fs';
import { runBatch, SIM_DEFAULTS } from '../web/shared/sim-core.js';

const i = process.argv.indexOf('--trials');
const trials = i > 0 ? Number(process.argv[i + 1]) : 300;
const adoptions = [0, 0.1, 0.2, 0.3, 0.5];
const results = {};
for (const v of [30, 50, 100]) {
  const t0 = Date.now();
  results[v] = runBatch({ params: { visibilityM: v }, adoptions, trials, seed0: 1 });
  const base = results[v][0].crashed.mean;
  console.log(
    `visibility ${v} m (${((Date.now() - t0) / 1000).toFixed(1)} s): ` +
      results[v].map((r) => `${Math.round(r.adoption * 100)}% -> ${r.crashed.mean} crashed (${r.adoption ? `-${Math.round((1 - r.crashed.mean / base) * 100)}%` : 'baseline'}), non-users ${(r.nonUserCrashRate * 100).toFixed(1)}%`).join(' | ')
  );
}
const out = { generatedAt: new Date().toISOString(), trials, params: SIM_DEFAULTS, adoptions, results };
writeFileSync(new URL('../web/data/montecarlo.json', import.meta.url), JSON.stringify(out, null, 1));
console.log('wrote web/data/montecarlo.json');
