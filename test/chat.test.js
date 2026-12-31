import { test } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { openDb } from '../src/db.js';
import { ingestMessage } from '../src/ingest.js';
import { createApp, tokenGuard } from '../src/app.js';
import { createChat } from '../src/chat.js';

const token = 'x'.repeat(32);

test('jeton local : trop court refusé, mauvais jeton interdit', async (t) => {
  assert.throws(() => tokenGuard(''));
  assert.throws(() => tokenGuard('court'));
  const server = createApp({ db: {}, status: {}, guard: tokenGuard(token) }).listen(0);
  t.after(() => server.close());
  for (const authorization of [undefined, 'Bearer ', `Bearer ${token}y`, token]) {
    const r = await fetch(`http://127.0.0.1:${server.address().port}/mcp`, { method: 'POST', headers: authorization ? { authorization } : {} });
    assert.equal(r.status, 403);
  }
});

test('un modèle compatible OpenAI appelle les outils', async (t) => {
  const db = openDb(':memory:');
  const me = '33600000000@s.whatsapp.net';
  db.saveMe(me);
  ingestMessage(db, { key: { remoteJid: me, id: 'n', fromMe: true }, messageTimestamp: Math.floor(Date.now() / 1000) - 60, message: { conversation: 'acheter du café' } });
  const mcp = createApp({ db, status: { connected: true }, guard: tokenGuard(token) }).listen(0);

  // Faux modèle : JSON invalide, puis arguments approximatifs, puis réponse
  const seen = [];
  const calls = ['{oups', '{"days":"7","limit":null}'];
  const llm = express().use(express.json({ limit: '1mb' })).post('/v1/chat/completions', (req, res) => {
    seen.push(req.body);
    const args = calls[seen.length - 1];
    res.json({ choices: [{ message: args
      ? { role: 'assistant', content: null, tool_calls: [{ id: `c${seen.length}`, type: 'function', function: { name: 'mes_notes', arguments: args } }] }
      : { role: 'assistant', content: '<think>hum</think>Acheter du café.' } }] });
  }).listen(0);
  t.after(() => { mcp.close(); llm.close(); });

  const chat = await createChat({ mcpUrl: `http://127.0.0.1:${mcp.address().port}/mcp`, token, llmUrl: `http://127.0.0.1:${llm.address().port}/v1/`, model: 'qwen3.5:9b' });
  assert.equal(await chat.ask('Mes notes ?'), 'Acheter du café.');
  assert.equal(seen[0].model, 'qwen3.5:9b');
  assert.equal(seen[0].tools.length, 5);
  const notes = seen[0].tools.find((x) => x.function.name === 'mes_notes').function.parameters;
  assert.equal(notes.properties.days.type, 'integer');
  assert.ok(!notes.required?.length);
  assert.match(seen[1].messages.at(-1).content, /^Erreur/);
  assert.match(seen[2].messages.at(-1).content, /acheter du café/);
  await chat.close();
});
