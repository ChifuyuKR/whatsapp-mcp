import { createRemoteJWKSet } from 'jose';
import { openDb } from './db.js';
import { createApp, accessGuard } from './app.js';
import { startWhatsApp } from './whatsapp.js';

const need = (n) => { const v = process.env[n]?.trim(); if (!v) { console.error(`Variable manquante : ${n}`); process.exit(1); } return v; };
const team = need('CF_TEAM_DOMAIN').replace(/^https?:\/\//, '').replace(/\/$/, '');
const issuer = `https://${team}`;
const guard = accessGuard({
  key: createRemoteJWKSet(new URL(`${issuer}/cdn-cgi/access/certs`)),
  issuer, audience: need('CF_ACCESS_AUD'), email: need('ALLOWED_EMAIL'),
});

process.umask(0o077);
const data = process.env.DATA_DIR ?? '/data';
const db = openDb(`${data}/messages.db`);
const status = { connected: false };
createApp({ db, status, guard }).listen(3000, () => console.log('Serveur MCP prêt sur le réseau interne.'));
await startWhatsApp(db, `${data}/auth`, status);
