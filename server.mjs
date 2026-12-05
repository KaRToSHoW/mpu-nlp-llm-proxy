import { createServer } from 'node:http';
import { Buffer } from 'node:buffer';

const { BASE_URL, MODEL, API_KEY } = process.env;
if (![BASE_URL, MODEL, API_KEY].every(value => value?.trim())) {
  throw new Error('Set BASE_URL, MODEL and API_KEY in .env');
}
const endpoint = new URL(BASE_URL);
if (!['https:', 'http:'].includes(endpoint.protocol) || endpoint.search || endpoint.hash) {
  throw new Error('BASE_URL must be an HTTP(S) API base URL without a query or fragment');
}
endpoint.pathname = endpoint.pathname.replace(/\/+$/, '') + '/chat/completions';

function reply(res, status, data, headers = {}) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', ...headers });
  res.end(JSON.stringify(data));
}

async function handle(req, res) {
  if (req.url.split('?')[0] !== '/ask') return reply(res, 404, { error: 'Not found' });
  if (req.method !== 'POST') return reply(res, 405, { error: 'Use POST' }, { Allow: 'POST' });
  if (req.headers['content-type']?.split(';')[0].trim().toLowerCase() !== 'application/json') {
    return reply(res, 415, { error: 'Expected application/json' });
  }

  const chunks = [];
  let bytes = 0;
  for await (const chunk of req) {
    bytes += chunk.length;
    if (bytes > 1024 * 1024) return reply(res, 413, { error: 'Body exceeds 1 MiB' });
    chunks.push(chunk);
  }
  let input;
  try {
    input = JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    return reply(res, 400, { error: 'Invalid JSON' });
  }
  if (typeof input?.query !== 'string' || !input.query.trim()) {
    return reply(res, 400, { error: 'query must be a non-empty string' });
  }

  const timeout = AbortSignal.timeout(120_000);
  try {
    const upstream = await fetch(endpoint, {
      method: 'POST',
      headers: { Authorization: `Bearer ${API_KEY}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ model: MODEL, messages: [{ role: 'user', content: input.query }] }),
      signal: timeout,
      redirect: 'error',
    });
    if (!upstream.ok) {
      await upstream.body?.cancel();
      return reply(res, 502, { error: `LLM returned HTTP ${upstream.status}` });
    }
    const completion = await upstream.json();
    const answer = completion?.choices?.[0]?.message?.content;
    if (typeof answer !== 'string') return reply(res, 502, { error: 'Invalid LLM response' });
    reply(res, 200, { answer });
  } catch {
    if (timeout.aborted) return reply(res, 504, { error: 'LLM request timed out' });
    reply(res, 502, { error: 'Failed to receive LLM response' });
  }
}

createServer((req, res) => {
  handle(req, res).catch(() => {
    if (!res.destroyed && !res.headersSent) reply(res, 500, { error: 'Request failed' });
  });
}).listen(5555, '0.0.0.0', () => console.log('Listening on port 5555'));
