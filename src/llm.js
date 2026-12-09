// Yeti Guard - plain-language explanation from any OpenAI-compatible chat API.
// Two modes:
//   direct: the browser calls {baseUrl}/chat/completions with the user's own key (key never leaves their browser except to that provider)
//   proxy:  the browser calls /api/explain on your own deployment, which holds the key server-side (see api/explain.js)

export const SYSTEM_PROMPT = `You are Yeti Guard, a calm, friendly risk explainer for people about to trade a token on the Sui blockchain.
You receive a JSON report produced by fixed rules: a verdict (OK, CAUTION or AVOID), red flags and facts.
Rules you must follow:
- Use ONLY the facts in the report. Never invent numbers, names or news.
- Keep the verdict exactly as given. You may never make it sound safer than the verdict.
- Plain words for a beginner, no jargon without a short explanation.
- This is not financial advice; do not tell the user to buy or sell. Help them understand the risk.
Reply with JSON only: {"headline": string (max 12 words), "explanation": string (max 110 words), "checks": [up to 3 short things to verify before trading]}`;

export function buildMessages(report) {
  return [
    { role: 'system', content: SYSTEM_PROMPT },
    { role: 'user', content: JSON.stringify({ verdict: report.verdict, flags: report.flags, facts: report.facts }) },
  ];
}

function parseReply(text) {
  const match = String(text || '').match(/\{[\s\S]*\}/);
  try {
    const j = JSON.parse(match ? match[0] : text);
    return {
      headline: String(j.headline || ''),
      explanation: String(j.explanation || ''),
      checks: Array.isArray(j.checks) ? j.checks.slice(0, 3).map(String) : [],
    };
  } catch {
    return { headline: '', explanation: String(text || '').slice(0, 900), checks: [] };
  }
}

export async function explain(report, { mode = 'direct', baseUrl, apiKey, model }) {
  let res;
  if (mode === 'proxy') {
    res = await fetch('/api/explain', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ report: { verdict: report.verdict, flags: report.flags, facts: report.facts } }),
    });
  } else {
    if (!apiKey) throw new Error('No API key set');
    const messages = buildMessages(report);
    res = await fetch(`${baseUrl.replace(/\/+$/, '')}/chat/completions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${apiKey}` },
      body: JSON.stringify({ model, messages, temperature: 0.2 }),
    });
  }
  if (!res.ok) throw new Error(`AI request failed (${res.status})`);
  const body = await res.json();
  return parseReply(body.choices?.[0]?.message?.content);
}
