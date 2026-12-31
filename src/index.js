import { createRemoteJWKSet } from 'jose';
import { openDb } from './db.js';
import { createApp, buildServer, accessGuard, tokenGuard } from './app.js';
import { createSubagent } from './subagent.js';
import { startWhatsApp } from './whatsapp.js';

const fail = (m) => { console.error(m); process.exit(1); };
const env = (n) => process.env[n]?.trim() ?? '';

// Deux accès indépendants, chacun sur son port : Cloudflare (3000) et local (3001).
const guards = [];
const CF = ['CF_TEAM_DOMAIN', 'CF_ACCESS_AUD', 'ALLOWED_EMAIL'];
const missing = CF.filter((n) => !env(n));
if (missing.length === 0) {
  const issuer = `https://${env('CF_TEAM_DOMAIN').replace(/^https?:\/\//, '').replace(/\/$/, '')}`;
  guards.push([3000, 'Cloudflare', accessGuard({
    key: createRemoteJWKSet(new URL(`${issuer}/cdn-cgi/access/certs`)),
    issuer, audience: env('CF_ACCESS_AUD'), email: env('ALLOWED_EMAIL'),
  })]);
} else if (missing.length < CF.length) fail(`Variables manquantes : ${missing.join(', ')}`);

if (env('LOCAL_TOKEN')) {
  try { guards.push([3001, 'local', tokenGuard(env('LOCAL_TOKEN'))]); } catch (e) { fail(e.message); }
}
if (!guards.length) fail(`Aucun accès configuré : définir ${CF.join(', ')} et/ou LOCAL_TOKEN.`);

// Sous-agent facultatif : un modèle local qui rend des rapports à l'agent central
const llmUrl = env('AGENT_LLM_URL');
const reportOnly = env('CLOUDFLARE_RAPPORT_SEUL') === '1';
if (reportOnly && !llmUrl) fail('CLOUDFLARE_RAPPORT_SEUL=1 demande AGENT_LLM_URL.');
const seconds = Number(env('AGENT_TIMEOUT') || 90);
if (!(seconds > 0)) fail('AGENT_TIMEOUT doit être un nombre de secondes.');

process.umask(0o077);
const data = process.env.DATA_DIR ?? '/data';
const db = openDb(`${data}/messages.db`);
const status = { connected: false };
const subagent = llmUrl && createSubagent({
  buildServer: () => buildServer(db, status),
  llm: { llmUrl, model: env('LLM_MODEL') || 'qwen3.5:9b', apiKey: env('LLM_API_KEY') },
  timeoutMs: seconds * 1000,
});
if (subagent) console.log('Sous-agent activé.');
for (const [port, name, guard] of guards) {
  createApp({ db, status, guard, subagent, reportOnly: reportOnly && name === 'Cloudflare' }).listen(port, (e) => (e ? fail(e.message) : console.log(`Accès ${name} prêt (port ${port}).`)));
}
await startWhatsApp(db, `${data}/auth`, status);
