// Yeti Guard - read-only data fetchers. All endpoints are public, keyless and allow browser (CORS) calls.
//   Sui GraphQL (mainnet):  https://graphql.mainnet.sui.io/graphql   -> coin metadata, supply state, regulation
//   GeckoTerminal API v2:   https://api.geckoterminal.com/api/v2      -> pools, liquidity, volume, age, holders
//   DexScreener API:        https://api.dexscreener.com                -> fallback pool data
import { normalizeCoinType } from './risk.js';

const SUI_GRAPHQL = 'https://graphql.mainnet.sui.io/graphql';
const GT = 'https://api.geckoterminal.com/api/v2/networks/sui-network';
const DS = 'https://api.dexscreener.com';

async function getJson(url, init) {
  const res = await fetch(url, { ...init, headers: { accept: 'application/json', ...(init?.headers || {}) } });
  if (!res.ok) throw new Error(`${new URL(url).host} answered ${res.status}`);
  return res.json();
}

const num = (v) => (v == null || v === '' ? null : Number(v));
const time = (v) => {
  const t = Date.parse(v);
  return Number.isNaN(t) ? null : t;
};

/** Coin metadata from Sui GraphQL. Returns null if the type has no metadata. */
export async function fetchCoinMeta(coinType) {
  const query = `query($t: String!) {
    coinMetadata(coinType: $t) {
      name symbol decimals description iconUrl supply supplyState regulatedState allowGlobalPause
      owner { __typename }
    }
  }`;
  const body = await getJson(SUI_GRAPHQL, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ query, variables: { t: coinType } }),
  });
  if (body.errors?.length) throw new Error(`Sui GraphQL: ${body.errors[0].message}`);
  const m = body.data?.coinMetadata;
  if (!m) return null;
  return { ...m, ownerKind: m.owner?.__typename ?? null };
}

/** Pools for a coin from GeckoTerminal, normalized. */
export async function fetchPoolsGeckoTerminal(coinType) {
  const url = `${GT}/tokens/${encodeURIComponent(coinType)}/pools?page=1`;
  const body = await getJson(url);
  const want = normalizeCoinType(coinType);
  return (body.data || []).map((p) => {
    const a = p.attributes;
    const baseId = (p.relationships?.base_token?.data?.id || '').replace(/^sui-network_/, '');
    const isBase = normalizeCoinType(baseId) === want;
    return {
      source: 'GeckoTerminal',
      name: a.name,
      dex: p.relationships?.dex?.data?.id ?? null,
      address: a.address,
      liquidityUsd: num(a.reserve_in_usd) ?? 0,
      volume24hUsd: num(a.volume_usd?.h24) ?? 0,
      // price_change_percentage is for the pool's base token; only trust it when our coin is the base
      priceChange24h: isBase ? num(a.price_change_percentage?.h24) : null,
      createdAt: time(a.pool_created_at),
      buys24h: a.transactions?.h24?.buys ?? null,
      sells24h: a.transactions?.h24?.sells ?? null,
      buyers24h: a.transactions?.h24?.buyers ?? null,
      sellers24h: a.transactions?.h24?.sellers ?? null,
      url: `https://www.geckoterminal.com/sui-network/pools/${a.address}`,
    };
  });
}

/** Holder distribution etc. from GeckoTerminal token info (may lag; carries its own date). */
export async function fetchTokenInfo(coinType) {
  const body = await getJson(`${GT}/tokens/${encodeURIComponent(coinType)}/info`);
  const a = body.data?.attributes || {};
  return {
    holdersCount: a.holders?.count ?? null,
    top10Pct: num(a.holders?.distribution_percentage?.top_10),
    holdersUpdatedAt: a.holders?.last_updated ?? null,
    gtVerified: a.gt_verified ?? null,
    gtScore: num(a.gt_score),
    isHoneypot: a.is_honeypot ?? 'unknown',
    websites: a.websites || [],
    twitter: a.twitter_handle || null,
  };
}

/** Fallback pool source: DexScreener. */
export async function fetchPoolsDexScreener(coinType) {
  const body = await getJson(`${DS}/token-pairs/v1/sui/${coinType}`);
  const want = normalizeCoinType(coinType);
  return (Array.isArray(body) ? body : []).map((p) => ({
    source: 'DexScreener',
    name: `${p.baseToken?.symbol}/${p.quoteToken?.symbol}`,
    dex: p.dexId,
    address: p.pairAddress,
    liquidityUsd: p.liquidity?.usd ?? 0,
    volume24hUsd: p.volume?.h24 ?? 0,
    priceChange24h: normalizeCoinType(p.baseToken?.address) === want ? p.priceChange?.h24 ?? null : null,
    createdAt: p.pairCreatedAt ?? null,
    buys24h: p.txns?.h24?.buys ?? null,
    sells24h: p.txns?.h24?.sells ?? null,
    buyers24h: null,
    sellers24h: null,
    url: p.url,
  }));
}

/** Gather everything; each source fails independently so one outage does not kill the check. */
export async function gather(coinType) {
  const notes = [];
  const [meta, gtPools, info] = await Promise.allSettled([
    fetchCoinMeta(coinType),
    fetchPoolsGeckoTerminal(coinType),
    fetchTokenInfo(coinType),
  ]);

  let pools = gtPools.status === 'fulfilled' ? gtPools.value : null;
  if (!pools || !pools.length) {
    if (gtPools.status === 'rejected') notes.push(`GeckoTerminal pools unavailable (${gtPools.reason.message}); used DexScreener.`);
    try {
      const ds = await fetchPoolsDexScreener(coinType);
      if (ds.length || !pools) pools = ds;
    } catch (e) {
      notes.push(`DexScreener unavailable (${e.message}).`);
      pools = pools || [];
    }
  }
  if (meta.status === 'rejected') notes.push(`Sui GraphQL unavailable (${meta.reason.message}).`);
  if (info.status === 'rejected') notes.push(`Holder data unavailable (${info.reason.message}).`);

  return {
    meta: meta.status === 'fulfilled' ? meta.value : null,
    metaFailed: meta.status === 'rejected',
    pools,
    info: info.status === 'fulfilled' ? info.value : null,
    notes,
  };
}
