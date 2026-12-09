# Yeti Guard

Check a Sui token or a planned swap before you trade. Yeti Guard pulls public on-chain and market data, runs transparent red-flag rules, and (optionally) asks an AI model to explain the verdict in plain words: **OK**, **CAUTION** or **AVOID**.

Read-only: no wallet connection, no signing, no trading. Built for CLAY Hackathon III (AI product track).

## What it checks
| Source | Data | Flags |
|---|---|---|
| Sui GraphQL (`graphql.mainnet.sui.io`) | coin metadata, supply state, regulated / global pause, metadata owner | mintable supply, deny-list issuer, global pause, editable metadata, unknown coin |
| GeckoTerminal API v2 | pools, liquidity, 24h volume, price change, pool age, buyers/sellers, holder distribution | thin liquidity, brand-new pool, pump or crash, zero sells, few traders, wash-like churn, top-10 concentration, honeypot flag |
| DexScreener API | fallback pool data | same market flags |
| Your input | side and USD size | estimated price impact |

Scoring: info 0, low 1, medium 2, high 3, critical 6 points. **OK** < 3, **CAUTION** 3-5, **AVOID** 6+ or any critical flag. The AI never decides or softens the verdict; it only explains it.

## Run locally
No build step. Any static server works:
```bash
npx serve .            # or: python3 -m http.server 8080
```
Open the printed URL, paste a coin type such as `0xdeeb7a4662eec9f2f3def03fb937a663dddaa2e215b8078a284d026b7946c270::deep::DEEP`.

Tests and a live check:
```bash
npm test               # rule engine unit tests (Node 18+)
npm run smoke          # live call to the real APIs for DEEP
```

## AI explanation (optional)
Open **AI explanation settings**:
- **Use my own key**: any OpenAI-compatible endpoint (base URL + model + key). The key stays in this browser (session only unless you tick Remember) and goes only to that provider.
- **Use this site's server**: deploy to Vercel and set `OPENAI_API_KEY` (and optionally `OPENAI_BASE_URL`, `OPENAI_MODEL`). `api/explain.js` builds the prompt server-side from the rule report, so the key cannot be reused as a free chatbot.

## Deploy for free
- **Vercel** (supports the optional proxy): import the repo, framework "Other", no build command, output directory `.`; add the env vars.
- **Netlify** or **GitHub Pages**: static only, so use "my own key" mode.

## Limits
- Holder data comes from GeckoTerminal and can be months old; it shows its own date. Top holders can include pools, exchanges and treasuries.
- Price impact is a constant-product estimate on the deepest pool. Concentrated-liquidity pools behave differently; always set a slippage limit.
- Free public APIs rate-limit (GeckoTerminal about 30 calls/minute per visitor).
- No tool catches every scam. Not financial advice.

## License
MIT
