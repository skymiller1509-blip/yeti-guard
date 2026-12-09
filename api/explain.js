// Optional serverless proxy (Vercel Node function) so visitors do not need their own AI key.
// Set these environment variables in the Vercel dashboard:
//   OPENAI_API_KEY   (required)  key for any OpenAI-compatible provider
//   OPENAI_BASE_URL  (optional)  default https://api.openai.com/v1
//   OPENAI_MODEL     (optional)  default gpt-4o-mini - change to any chat model your provider offers
// The browser sends only the rule report; the prompt is built HERE, so the key cannot be used
// as a free general-purpose chatbot by someone calling this endpoint directly.
import { buildMessages } from '../src/llm.js';

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    res.status(405).json({ error: 'POST only' });
    return;
  }
  const key = process.env.OPENAI_API_KEY;
  if (!key) {
    res.status(500).json({ error: 'OPENAI_API_KEY is not set on the server' });
    return;
  }
  const report = req.body?.report;
  const verdicts = ['OK', 'CAUTION', 'AVOID'];
  if (!report || !verdicts.includes(report.verdict) || !Array.isArray(report.flags) || JSON.stringify(report).length > 12000) {
    res.status(400).json({ error: 'bad request' });
    return;
  }
  const messages = buildMessages(report);
  const base = (process.env.OPENAI_BASE_URL || 'https://api.openai.com/v1').replace(/\/+$/, '');
  const upstream = await fetch(`${base}/chat/completions`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${key}` },
    body: JSON.stringify({
      model: process.env.OPENAI_MODEL || 'gpt-4o-mini',
      messages,
      temperature: 0.2,
      max_tokens: 400,
    }),
  });
  const body = await upstream.json().catch(() => ({}));
  res.status(upstream.status).json(body);
}
