import http from 'node:http';
import assert from 'node:assert/strict';
import { OpenAiCompatProvider, createOpenAiCompatProvider } from '../../src/providers/openai-compat.provider.js';

/** A stand-in for a free-tier provider: answers one request, or refuses with 429 to prove the fallback. */
function stub({ status = 200, chunks = ['أهلاً', ' بيك!'] } = {}) {
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (d) => { body += d; });
    req.on('end', () => {
      if (status !== 200) {
        res.writeHead(status, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: { message: 'rate limit exceeded' } }));
        return;
      }
      const parsed = JSON.parse(body);
      assert.equal(parsed.stream, true);
      assert.ok(parsed.messages[0].role === 'system');
      res.writeHead(200, { 'Content-Type': 'text/event-stream' });
      for (const c of chunks) res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: c } }] })}\n\n`);
      res.write('data: [DONE]\n\n');
      res.end();
    });
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve({ server, port: server.address().port })));
}

const messages = [{ role: 'user', content: 'عايز لابتوب للبرمجة في حدود 20 ألف' }];

// 1. a normal streaming answer
{
  const { server, port } = await stub();
  const p = new OpenAiCompatProvider({ baseUrl: `http://127.0.0.1:${port}/v1`, apiKey: 'k'.repeat(12), model: 'test-model' });
  let text = '';
  for await (const chunk of p.stream({ system: 'sys', messages })) text += chunk;
  server.close();
  assert.equal(text, 'أهلاً بيك!');
  console.log('stream ok:', text);
}

// 2. a 429 surfaces as a typed error, which is what makes the advisor fall back
{
  const { server, port } = await stub({ status: 429 });
  const p = new OpenAiCompatProvider({ baseUrl: `http://127.0.0.1:${port}/v1`, apiKey: 'k'.repeat(12), model: 'test-model' });
  let caught = null;
  try { for await (const _ of p.stream({ system: 's', messages })) { /* consume */ } } catch (err) { caught = err; }
  server.close();
  assert.ok(caught, 'a 429 must throw');
  assert.equal(caught.status, 429);
  console.log('429 surfaces:', caught.message.slice(0, 40));
}

// 3. no key, or a key without a model id, means no provider at all
{
  assert.equal(createOpenAiCompatProvider({ aiApiKey: null, aiBaseUrl: null, aiModel: null }), null);
  assert.equal(createOpenAiCompatProvider({ aiApiKey: 'k'.repeat(12), aiBaseUrl: 'https://x.example/v1', aiModel: null }), null);
  console.log('null provider without key or model ok');
}
