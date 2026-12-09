// Run with: node --test test/
import test from 'node:test';
import assert from 'node:assert/strict';
import { analyze, normalizeCoinType, isCoinType } from '../src/risk.js';

const NOW = Date.parse('2026-12-09T12:00:00Z');
const DAY = 86_400_000;

const healthyMeta = { name: 'Good', symbol: 'GOOD', decimals: 9, supplyState: 'FIXED', regulatedState: 'UNREGULATED', allowGlobalPause: false, ownerKind: 'Shared' };
const deepPool = { name: 'GOOD / SUI', dex: 'cetus', liquidityUsd: 2_000_000, volume24hUsd: 400_000, priceChange24h: 2, createdAt: NOW - 400 * DAY, buys24h: 900, sells24h: 850, buyers24h: 300, sellers24h: 280, url: 'x' };

test('coin type helpers', () => {
  assert.equal(normalizeCoinType('0x0000000000000000000000000000000000000000000000000000000000000002::sui::SUI'), '0x2::sui::sui');
  assert.ok(isCoinType('0x2::sui::SUI'));
  assert.ok(!isCoinType('SUI'));
  assert.ok(!isCoinType('0x2::sui'));
});

test('healthy token is OK', () => {
  const r = analyze({ coinType: '0xabc::good::GOOD', meta: healthyMeta, pools: [deepPool], info: { top10Pct: 30 }, now: NOW });
  assert.equal(r.verdict, 'OK');
});

test('no pools is AVOID', () => {
  const r = analyze({ coinType: '0xabc::x::X', meta: healthyMeta, pools: [], now: NOW });
  assert.equal(r.verdict, 'AVOID');
  assert.ok(r.flags.some((f) => f.id === 'no_pools'));
});

test('fresh thin pool with concentrated holders is AVOID', () => {
  const pool = { ...deepPool, liquidityUsd: 4_000, volume24hUsd: 90_000, priceChange24h: 350, createdAt: NOW - 3 * 3_600_000, buyers24h: 4, sellers24h: 2 };
  const r = analyze({ coinType: '0xabc::meme::MEME', meta: { ...healthyMeta, supplyState: null }, pools: [pool], info: { top10Pct: 95 }, now: NOW });
  assert.equal(r.verdict, 'AVOID');
  for (const id of ['liquidity_tiny', 'pool_new', 'pumped', 'concentration_extreme']) assert.ok(r.flags.some((f) => f.id === id), id);
});

test('big trade into a mid pool raises impact flag', () => {
  const pool = { ...deepPool, liquidityUsd: 60_000 };
  const r = analyze({ coinType: '0xabc::good::GOOD', meta: healthyMeta, pools: [pool], trade: { side: 'buy', amountUsd: 5_000 }, now: NOW });
  assert.ok(r.facts.trade.estimatedImpactPct > 10);
  assert.ok(r.flags.some((f) => f.id === 'impact_huge'));
  assert.notEqual(r.verdict, 'OK');
});

test('unknown pool dates (epoch 0) are ignored, not treated as new', () => {
  const r = analyze({ coinType: '0xabc::good::GOOD', meta: healthyMeta, pools: [{ ...deepPool, createdAt: 0 }], now: NOW });
  assert.ok(!r.flags.some((f) => f.id === 'pool_new'));
});

test('metadata outage is not treated as missing metadata', () => {
  const r = analyze({ coinType: '0xabc::good::GOOD', meta: null, metaUnavailable: true, pools: [deepPool], now: NOW });
  assert.ok(r.flags.some((f) => f.id === 'meta_unchecked'));
  assert.ok(!r.flags.some((f) => f.id === 'no_metadata'));
});

test('honeypot flag is always AVOID', () => {
  const r = analyze({ coinType: '0xabc::good::GOOD', meta: healthyMeta, pools: [deepPool], info: { isHoneypot: 'yes' }, now: NOW });
  assert.equal(r.verdict, 'AVOID');
});
