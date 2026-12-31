import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPair, SignJWT } from 'jose';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { openDb } from '../src/db.js';
import { ingestMessage } from '../src/ingest.js';
import { createApp, accessGuard } from '../src/app.js';

const now = Math.floor(Date.now() / 1000);
const msg = (jid, id, fromMe, text, ago, extra = {}) =>
  ({ key: { remoteJid: jid, id, fromMe, ...extra }, messageTimestamp: now - ago, message: { conversation: text }, pushName: 'Alex' });

test('lecture, notes, sans réponse et contrôle d’accès', async (t) => {
  const db = openDb(':memory:');
  const me = '33600000000@s.whatsapp.net';
  db.saveMe(me);
  db.saveLid('999@lid', me);
  ingestMessage(db, msg('999@lid', 'n1', true, 'tester Proxmox 100%', 3600));
  ingestMessage(db, msg('33611111111@s.whatsapp.net', 'a', false, 'tu viens ?', 2 * 86400));
  ingestMessage(db, msg('33622222222@s.whatsapp.net', 'b', false, 'salut', 2 * 86400));
  ingestMessage(db, msg('33622222222@s.whatsapp.net', 'c', true, 'hello', 86400));
  ingestMessage(db, { ...msg('33633333333@s.whatsapp.net', 'v', false, '', 90000), message: { viewOnceMessageV2: { message: { imageMessage: {} } } } });

  const { publicKey, privateKey } = await generateKeyPair('RS256');
  const guard = accessGuard({ key: publicKey, issuer: 'https://x', audience: 'aud', email: 'moi@ex.fr' });
  const server = createApp({ db, status: { connected: true }, guard }).listen(0);
  t.after(() => server.close());
  const url = new URL(`http://127.0.0.1:${server.address().port}/mcp`);
  const sign = (email, audience = 'aud') => new SignJWT({ email }).setProtectedHeader({ alg: 'RS256' })
    .setIssuer('https://x').setAudience(audience).setExpirationTime('1m').sign(privateKey);

  for (const bad of [undefined, 'abc', await sign('autre@ex.fr'), await sign('moi@ex.fr', 'autre')]) {
    const r = await fetch(url, { method: 'POST', headers: bad ? { 'cf-access-jwt-assertion': bad } : {} });
    assert.equal(r.status, 403);
  }

  const client = new Client({ name: 'test', version: '1' });
  await client.connect(new StreamableHTTPClientTransport(url, { requestInit: { headers: { 'cf-access-jwt-assertion': await sign('moi@ex.fr') } } }));
  const call = async (name, args = {}) => JSON.parse((await client.callTool({ name, arguments: args })).content[0].text).resultats;
  assert.equal((await client.listTools()).tools.length, 5);
  assert.equal((await call('mes_notes'))[0].texte, 'tester Proxmox 100%');
  const waiting = await call('sans_reponse');
  assert.deepEqual(waiting.map((m) => m.texte), ['tu viens ?']);
  assert.equal((await call('chercher_messages', { query: '100%' })).length, 1);
  assert.equal((await call('lister_discussions')).length, 3);
  assert.equal((await call('lire_discussion', { chatId: '33622222222@s.whatsapp.net' })).length, 2);
  await client.close();
});
