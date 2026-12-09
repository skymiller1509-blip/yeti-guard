// Yeti Guard - UI wiring.
import { gather } from './data.js';
import { analyze, isCoinType, ruleSummary } from './risk.js';
import { explain } from './llm.js';

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const money = (n) => (n == null ? 'n/a' : `$${Number(n).toLocaleString('en-US', { maximumFractionDigits: 0 })}`);

// ---------- settings (key kept in sessionStorage unless the user opts in to remembering it) ----------
const SKEY = 'yetiguard.settings';
function loadSettings() {
  const saved = JSON.parse(localStorage.getItem(SKEY) || '{}');
  const key = localStorage.getItem(`${SKEY}.key`) || sessionStorage.getItem(`${SKEY}.key`) || '';
  return { mode: 'direct', baseUrl: 'https://api.openai.com/v1', model: 'gpt-4o-mini', ...saved, apiKey: key };
}
function fillSettings(s) {
  $('mode').value = s.mode; $('base').value = s.baseUrl; $('model').value = s.model; $('key').value = s.apiKey;
  $('remember').checked = !!localStorage.getItem(`${SKEY}.key`);
}
$('save').addEventListener('click', () => {
  const s = { mode: $('mode').value, baseUrl: $('base').value.trim(), model: $('model').value.trim() };
  localStorage.setItem(SKEY, JSON.stringify(s));
  const key = $('key').value.trim();
  localStorage.removeItem(`${SKEY}.key`); sessionStorage.removeItem(`${SKEY}.key`);
  if (key) ($('remember').checked ? localStorage : sessionStorage).setItem(`${SKEY}.key`, key);
  $('save').textContent = 'Saved';
  setTimeout(() => ($('save').textContent = 'Save settings'), 1200);
});
fillSettings(loadSettings());

// ---------- example buttons ----------
document.querySelectorAll('[data-coin]').forEach((b) =>
  b.addEventListener('click', () => { $('coin').value = b.dataset.coin; }));

$('fresh').addEventListener('click', async () => {
  $('fresh').disabled = true;
  try {
    const r = await fetch('https://api.geckoterminal.com/api/v2/networks/sui-network/new_pools?page=1');
    const body = await r.json();
    const pool = (body.data || []).find((p) => !/::sui::SUI$/i.test(p.relationships?.base_token?.data?.id || ''));
    if (pool) $('coin').value = pool.relationships.base_token.data.id.replace(/^sui-network_/, '');
  } catch {
    $('coin').value = '';
    $('coin').placeholder = 'Could not load new pools right now';
  } finally {
    $('fresh').disabled = false;
  }
});

// ---------- the check ----------
$('check-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const coinType = $('coin').value.trim();
  if (!isCoinType(coinType)) {
    alert('That does not look like a Sui coin type. It should look like 0x...::module::NAME');
    return;
  }
  const amount = Number($('amount').value);
  const trade = amount > 0 ? { side: $('side').value, amountUsd: amount } : null;

  $('go').disabled = true;
  $('go').textContent = 'Sniffing...';
  try {
    const data = await gather(coinType);
    const report = analyze({ coinType, meta: data.meta, metaUnavailable: data.metaFailed, pools: data.pools, info: data.info, trade });
    render(report, data, { headline: '', explanation: ruleSummary(report), checks: [] });

    const s = loadSettings();
    if (s.mode === 'proxy' || s.apiKey) {
      $('explanation').textContent = 'Asking the AI to explain this in plain words...';
      try {
        const ai = await explain(report, s);
        render(report, data, ai);
      } catch (err) {
        render(report, data, { headline: '', explanation: `${ruleSummary(report)} (AI explanation unavailable: ${err.message})`, checks: [] });
      }
    }
  } catch (err) {
    alert(`Could not complete the check: ${err.message}`);
  } finally {
    $('go').disabled = false;
    $('go').textContent = 'Check it';
  }
});

function render(report, data, ai) {
  $('result').hidden = false;
  // The yeti reacts to the verdict — his face and one-liner, never the facts.
  // Guarded so a reaction failure can never break the verdict itself.
  try {
    const REACTIONS = {
      OK: ['\u{1F60E}', 'Smells clean. The yeti approves.'],
      CAUTION: ['\u{1F928}', 'Hmm. The yeti smells something fishy here. Read the flags below.'],
      AVOID: ['\u{1F631}', 'NOPE. The yeti is already running. You should too.'],
    };
    const [face, line] = REACTIONS[report.verdict] || ['\u26C4', ''];
    const faceEl = $('yeti-face');
    faceEl.textContent = face;
    $('yeti-line').textContent = line;
    faceEl.classList.remove('react');
    void faceEl.offsetWidth;
    faceEl.classList.add('react');
  } catch { /* the verdict below still renders */ }
  const v = $('verdict');
  v.className = `verdict ${report.verdict}`;
  v.textContent = report.verdict;
  $('headline').textContent = ai.headline || { OK: 'No major red flags found', CAUTION: 'Some real risks here', AVOID: 'Serious red flags' }[report.verdict];
  $('explanation').textContent = ai.explanation;
  $('checks').innerHTML = ai.checks.map((c) => `<li>${esc(c)}</li>`).join('');

  $('flags').innerHTML = report.flags.length
    ? report.flags.map((f) => `<li><span class="sev ${f.severity}">${f.severity}</span><b>${esc(f.title)}</b><br><span class="muted">${esc(f.detail)}</span></li>`).join('')
    : '<li>None.</li>';

  const f = report.facts;
  const rows = [
    ['Token', `${esc(f.name ?? '?')} (${esc(f.symbol ?? '?')})`],
    ['Supply', esc(f.supplyState)],
    ['Pools found', f.poolsFound],
    ['Total liquidity', money(f.totalLiquidityUsd)],
    ['24h volume', money(f.volume24hUsd)],
    ['Deepest pool', f.topPool ? `<a href="${esc(f.topPool.url)}" target="_blank" rel="noopener">${esc(f.topPool.name)}</a> on ${esc(f.topPool.dex)}` : 'none'],
    ['Holders', f.holders?.count != null ? `${f.holders.count.toLocaleString('en-US')} (top 10 hold ${f.holders.top10Pct ?? '?'}%, as of ${esc((f.holders.asOf || '').slice(0, 10) || '?')})` : 'n/a'],
    ['Your trade', f.trade ? `${esc(f.trade.side)} ${money(f.trade.amountUsd)}, est. impact ${f.trade.estimatedImpactPct ?? '?'}%` : 'not given'],
    ['Explorer', `<a href="https://suivision.xyz/coin/${encodeURIComponent(f.coinType)}" target="_blank" rel="noopener">SuiVision</a>`],
  ];
  $('facts').innerHTML = rows.map(([k, val]) => `<dt>${k}</dt><dd>${val}</dd>`).join('');
  $('notes').textContent = [
    `Verdict from rules: ${report.points} risk points (OK < 3, CAUTION 3-5, AVOID 6+ or any critical flag).`,
    ...data.notes,
  ].join(' ');
}
