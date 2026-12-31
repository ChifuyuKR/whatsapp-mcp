import { test } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { openDb } from '../src/db.js';
import { ingestMessage } from '../src/ingest.js';
import { createApp, buildServer, tokenGuard } from '../src/app.js';
import { createSubagent } from '../src/subagent.js';

const token = 'x'.repeat(32);

async function setup(t, { reply, reportOnly, timeoutMs }) {
  const db = openDb(':memory:');
  const status = { connected: true };
  ingestMessage(db, { key: { remoteJid: '33611111111@s.whatsapp.net', id: 'a', fromMe: false }, pushName: 'Alex',
    messageTimestamp: Math.floor(Date.now() / 1000) - 2 * 86400, message: { conversation: 'tu viens samedi ?' } });
  const seen = [];
  const llm = express().use(express.json({ limit: '1mb' })).post('/v1/chat/completions', (req, res) => {
    seen.push(req.body);
    reply(res, seen.length);
  }).listen(0);
  const subagent = createSubagent({ buildServer: () => buildServer(db, status), timeoutMs,
    llm: { llmUrl: `http://127.0.0.1:${llm.address().port}/v1`, model: 'qwen3.5:9b' } });
  const mcp = createApp({ db, status, guard: tokenGuard(token), subagent, reportOnly }).listen(0);
  const client = new Client({ name: 'central', version: '1' });
  await client.connect(new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${mcp.address().port}/mcp`), { requestInit: { headers: { authorization: `Bearer ${token}` } } }));
  t.after(async () => { await client.close(); for (const s of [mcp, llm]) { s.closeAllConnections(); s.close(); } });
  return { client, seen };
}
const say = (res, message) => res.json({ choices: [{ message: { role: 'assistant', ...message } }] });
const useTool = (name) => ({ content: null, tool_calls: [{ id: 'c', type: 'function', function: { name, arguments: '{}' } }] });

test('l’agent central ne reçoit que le rapport du sous-agent', async (t) => {
  const { client, seen } = await setup(t, { reportOnly: true,
    reply: (res, n) => say(res, n === 1 ? useTool('sans_reponse') : { content: 'Alex attend ta réponse pour samedi.' }) });
  assert.deepEqual((await client.listTools()).tools.map((x) => x.name), ['rapport']);
  const r = await client.callTool({ name: 'rapport', arguments: {} });
  assert.deepEqual(JSON.parse(r.content[0].text), { whatsapp_connecte: true, rapport: 'Alex attend ta réponse pour samedi.' });
  assert.match(seen[0].messages[0].content, /sous-agent/);
  assert.match(seen[0].messages[1].content, /rapport du jour/);
  assert.deepEqual(seen[0].tools.length, 5); // le sous-agent lit tout, mais ne peut pas se relancer lui-même
  assert.match(seen[1].messages.at(-1).content, /tu viens samedi/);
  const direct = await client.callTool({ name: 'lister_discussions', arguments: {} }).catch((e) => ({ isError: true, e }));
  assert.equal(direct.isError, true);
});

test('sans restriction, l’agent central garde aussi les outils directs', async (t) => {
  const { client } = await setup(t, { reply: (res) => say(res, { content: 'ok' }) });
  assert.equal((await client.listTools()).tools.length, 6);
});

test('un rapport trop long est abandonné, et un seul tourne à la fois', async (t) => {
  const { client } = await setup(t, { timeoutMs: 600, reply: () => {} });
  const [a, b] = await Promise.all([1, 2].map(() => client.callTool({ name: 'rapport', arguments: {} })));
  const errors = [a, b].map((r) => (assert.equal(r.isError, true), r.content[0].text)).sort();
  assert.match(errors[0], /non terminé en 0.6 s/);
  assert.match(errors[1], /déjà en cours/);
  // la place est bien libérée ensuite
  assert.match((await client.callTool({ name: 'rapport', arguments: {} })).content[0].text, /non terminé/);
});
