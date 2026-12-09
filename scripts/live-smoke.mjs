// Live smoke test against the real public APIs (needs internet; Node 18+).
// Usage: node scripts/live-smoke.mjs [coinType]
import { gather } from '../src/data.js';
import { analyze } from '../src/risk.js';

const coinType = process.argv[2] || '0xdeeb7a4662eec9f2f3def03fb937a663dddaa2e215b8078a284d026b7946c270::deep::DEEP';
const data = await gather(coinType);
const report = analyze({ coinType, meta: data.meta, metaUnavailable: data.metaFailed, pools: data.pools, info: data.info, trade: { side: 'buy', amountUsd: 1000 } });
console.log(JSON.stringify({ verdict: report.verdict, points: report.points, flags: report.flags.map((f) => `${f.severity}: ${f.title}`), facts: report.facts, notes: data.notes }, null, 2));
