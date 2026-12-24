import { compareScenarios } from '../src/core.js';

const seed = Number(process.argv[2] ?? 42);
const runs = Number(process.argv[3] ?? 20);
const steps = Number(process.argv[4] ?? 600);
console.log(`LATTICE benchmark | seed=${seed} | paired runs=${runs} | ticks=${steps}`);
for (const target of ['shock', 'drought', 'burst']) {
  const start = performance.now();
  const result = compareScenarios({ seed, runs, steps, target });
  console.log(`\n${target.toUpperCase()} vs CALM (${Math.round(performance.now() - start)} ms)`);
  console.table(result.rows.map(row => ({
    metric: row.key,
    baseline: Number(row.baseline.toFixed(4)),
    stressed: Number(row.stressed.toFixed(4)),
    delta: Number(row.delta.toFixed(4)),
    '95% low': Number(row.low95.toFixed(4)),
    '95% high': Number(row.high95.toFixed(4)),
  })));
}
