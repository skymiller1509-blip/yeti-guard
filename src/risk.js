// Yeti Guard - rule engine. Pure functions, no network, so it runs in the browser and in Node tests.
//
// The verdict is decided HERE, by transparent rules. The AI model only explains it in plain
// words; it is never allowed to make a verdict safer than these rules say.

export const SEVERITY_POINTS = { info: 0, low: 1, medium: 2, high: 3, critical: 6 };

/** Normalize a coin type so `0x2::sui::SUI` and `0x000...02::sui::SUI` compare equal. */
export function normalizeCoinType(t) {
  const parts = String(t || '').trim().split('::');
  if (parts.length !== 3) return String(t || '').trim().toLowerCase();
  let addr = parts[0].toLowerCase().replace(/^0x/, '').replace(/^0+/, '');
  if (!addr) addr = '0';
  return `0x${addr}::${parts[1]}::${parts[2]}`.toLowerCase();
}

export function isCoinType(t) {
  return /^0x[0-9a-fA-F]{1,64}::[A-Za-z_][A-Za-z0-9_]*::[A-Za-z_][A-Za-z0-9_]*$/.test(String(t || '').trim());
}

const usd = (n) =>
  n == null || Number.isNaN(n) ? 'n/a'
    : n >= 1e9 ? `$${(n / 1e9).toFixed(2)}B`
    : n >= 1e6 ? `$${(n / 1e6).toFixed(2)}M`
    : n >= 1e3 ? `$${(n / 1e3).toFixed(1)}K`
    : `$${n.toFixed(2)}`;

/**
 * @param {object} input
 * @param {string} input.coinType
 * @param {boolean} [input.metaUnavailable] true when the metadata source failed (do not treat as missing)
 * @param {object|null} input.meta   Sui GraphQL coinMetadata (name, symbol, decimals, supply, supplyState, regulatedState, allowGlobalPause, ownerKind) or null
 * @param {Array}  input.pools       normalized pools: { name, dex, liquidityUsd, volume24hUsd, priceChange24h, createdAt (ms|null), buys24h, sells24h, buyers24h, sellers24h, url }
 * @param {object|null} input.info   token info: { holdersCount, top10Pct, holdersUpdatedAt, gtVerified, isHoneypot }
 * @param {object|null} input.trade  { side: 'buy'|'sell', amountUsd: number }
 * @param {number} [input.now]       ms timestamp (for tests)
 */
export function analyze({ coinType, meta = null, metaUnavailable = false, pools = [], info = null, trade = null, now = Date.now() }) {
  const flags = [];
  const add = (id, severity, title, detail) => flags.push({ id, severity, title, detail });

  // ---------- token identity / contract-level checks ----------
  if (metaUnavailable) {
    add('meta_unchecked', 'low', 'Could not check the coin contract settings',
      'The Sui GraphQL service did not answer, so supply and freeze settings were not checked this time.');
  } else if (!meta) {
    add('no_metadata', 'medium', 'No coin metadata found on Sui',
      'The Sui GraphQL API returned no metadata for this coin type. Double-check the address; scam copies often use a lookalike type.');
  } else {
    if (meta.supplyState === 'FIXED') {
      add('supply_fixed', 'info', 'Supply is fixed', 'Nobody can mint more of this coin.');
    } else if (meta.supplyState === 'BURN_ONLY') {
      add('supply_burn_only', 'info', 'Supply can only go down', 'New coins cannot be minted.');
    } else {
      add('mintable', 'low', 'More coins may be mintable',
        'The supply is not marked fixed, so whoever holds the minting capability (TreasuryCap) may be able to create more coins and dilute holders.');
    }
    if (meta.regulatedState === 'REGULATED') {
      add('regulated', 'medium', 'Issuer can block addresses',
        'This is a regulated coin: the issuer can add addresses to a deny list, which can stop them from using it.');
    }
    if (meta.allowGlobalPause) {
      add('global_pause', 'medium', 'Issuer can pause all transfers', 'The coin allows a global pause of all activity.');
    }
    if (meta.ownerKind === 'AddressOwner') {
      add('metadata_mutable', 'low', 'Name and logo can be changed',
        'The metadata object is owned by an address, so the owner can change the name, symbol or icon later.');
    }
  }

  // ---------- holders ----------
  if (info && info.top10Pct != null) {
    const p = info.top10Pct;
    const when = info.holdersUpdatedAt ? ` (data as of ${info.holdersUpdatedAt.slice(0, 10)})` : '';
    if (p >= 90) add('concentration_extreme', 'high', `Top 10 wallets hold ${p.toFixed(1)}%`, `A few wallets could crash the price by selling${when}. Some of these may be pools, exchanges or a treasury.`);
    else if (p >= 60) add('concentration_high', 'medium', `Top 10 wallets hold ${p.toFixed(1)}%`, `Ownership is concentrated${when}. Check whether the big wallets are pools, exchanges or the team.`);
  }
  if (info && info.isHoneypot === 'yes') {
    add('honeypot', 'critical', 'Flagged as a honeypot', 'The data provider flags this token as one you may not be able to sell.');
  }

  // ---------- market checks ----------
  const sorted = [...pools].sort((a, b) => (b.liquidityUsd || 0) - (a.liquidityUsd || 0));
  const top = sorted[0] || null;
  const totalLiq = sorted.reduce((s, p) => s + (p.liquidityUsd || 0), 0);
  const totalVol = sorted.reduce((s, p) => s + (p.volume24hUsd || 0), 0);

  if (!top) {
    add('no_pools', 'critical', 'No trading pools found',
      'No DEX pool was found for this coin. If you buy it somewhere, you may have nowhere to sell it.');
  } else {
    if (totalLiq < 10_000) add('liquidity_tiny', 'high', `Very low liquidity (${usd(totalLiq)})`, 'Small trades move the price a lot, and exiting can be hard.');
    else if (totalLiq < 100_000) add('liquidity_low', 'medium', `Low liquidity (${usd(totalLiq)})`, 'Larger trades will have noticeable price impact.');

    const created = sorted.map((p) => p.createdAt).filter((t) => t && t > 86400000); // ignore unknown/epoch-0 dates
    if (created.length) {
      const oldest = Math.min(...created);
      const ageH = (now - oldest) / 3_600_000;
      if (ageH < 24) add('pool_new', 'high', `Oldest pool is only ${Math.max(1, Math.round(ageH))}h old`, 'Brand-new tokens carry the highest rug-pull and pump-and-dump risk.');
      else if (ageH < 24 * 7) add('pool_young', 'medium', `Oldest pool is ${Math.round(ageH / 24)} days old`, 'Young markets are volatile and have little history.');
    }

    if (top.priceChange24h != null) {
      if (top.priceChange24h >= 100) add('pumped', 'medium', `Up ${top.priceChange24h.toFixed(0)}% in 24h`, 'Buying after a huge spike often means buying from early sellers.');
      if (top.priceChange24h <= -50) add('dumped', 'high', `Down ${Math.abs(top.priceChange24h).toFixed(0)}% in 24h`, 'A crash this size can signal a rug pull or insiders exiting.');
    }

    if (top.buys24h >= 20 && top.sells24h === 0) {
      add('no_sells', 'high', 'Many buys, zero sells in 24h', 'A market where nobody sells can mean people are unable to sell.');
    }
    const traders = (top.buyers24h || 0) + (top.sellers24h || 0);
    if (top.buyers24h != null && traders < 10) {
      add('few_traders', 'medium', `Only ${traders} wallets traded in 24h`, 'Thin activity makes prices easy to push around.');
    }
    if (totalLiq > 0 && totalVol / totalLiq > 10) {
      add('churn', 'low', '24h volume is over 10x liquidity', 'Very high turnover can come from bots or wash trading.');
    }
  }

  // ---------- the specific trade ----------
  let impactPct = null;
  if (trade && trade.amountUsd > 0 && top && top.liquidityUsd > 0) {
    // Rough constant-product estimate on the deepest pool: impact = x / (R/2 + x).
    // Concentrated-liquidity pools can be better or worse than this.
    const half = top.liquidityUsd / 2;
    impactPct = (trade.amountUsd / (half + trade.amountUsd)) * 100;
    if (impactPct >= 10) add('impact_huge', 'high', `Estimated price impact about ${impactPct.toFixed(1)}%`, `A ${usd(trade.amountUsd)} ${trade.side} is large for this pool. Split it, or use a smaller size.`);
    else if (impactPct >= 3) add('impact_high', 'medium', `Estimated price impact about ${impactPct.toFixed(1)}%`, 'Set a tight slippage limit, or trade a smaller amount.');
  }

  // ---------- verdict ----------
  const points = flags.reduce((s, f) => s + SEVERITY_POINTS[f.severity], 0);
  const critical = flags.some((f) => f.severity === 'critical');
  const verdict = critical || points >= 6 ? 'AVOID' : points >= 3 ? 'CAUTION' : 'OK';

  const facts = {
    coinType,
    name: meta?.name ?? null,
    symbol: meta?.symbol ?? null,
    decimals: meta?.decimals ?? null,
    supplyState: meta?.supplyState ?? 'UNKNOWN',
    poolsFound: sorted.length,
    totalLiquidityUsd: Math.round(totalLiq),
    volume24hUsd: Math.round(totalVol),
    topPool: top ? { name: top.name, dex: top.dex, liquidityUsd: Math.round(top.liquidityUsd || 0), priceChange24h: top.priceChange24h, url: top.url } : null,
    holders: info ? { count: info.holdersCount ?? null, top10Pct: info.top10Pct ?? null, asOf: info.holdersUpdatedAt ?? null } : null,
    trade: trade ? { ...trade, estimatedImpactPct: impactPct == null ? null : Number(impactPct.toFixed(2)) } : null,
  };

  const order = ['critical', 'high', 'medium', 'low', 'info'];
  flags.sort((a, b) => order.indexOf(a.severity) - order.indexOf(b.severity));
  return { verdict, points, flags, facts };
}

/** Plain summary used when no AI key is set, and as the AI's input. */
export function ruleSummary(report) {
  const bad = report.flags.filter((f) => f.severity !== 'info');
  if (!bad.length) return 'No red flags found by the rules. That is not a guarantee; always size trades carefully.';
  return bad.slice(0, 3).map((f) => f.title).join('; ') + '.';
}
