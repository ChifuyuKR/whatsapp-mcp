import { createRemoteJWKSet } from 'jose';
import { openDb } from './db.js';
import { createApp, accessGuard, tokenGuard } from './app.js';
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

process.umask(0o077);
const data = process.env.DATA_DIR ?? '/data';
const db = openDb(`${data}/messages.db`);
const status = { connected: false };
for (const [port, name, guard] of guards) {
  createApp({ db, status, guard }).listen(port, (e) => (e ? fail(e.message) : console.log(`Accès ${name} prêt (port ${port}).`)));
}
await startWhatsApp(db, `${data}/auth`, status);
