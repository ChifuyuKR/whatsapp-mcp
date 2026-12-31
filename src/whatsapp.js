// Connexion à WhatsApp en "appareil lié". Ce code ne fait que recevoir :
// il n'appelle aucune fonction d'envoi, de lecture ou de modification.
import { mkdirSync } from 'node:fs';
import makeWASocket, { useMultiFileAuthState, DisconnectReason, Browsers, fetchLatestWaWebVersion, jidNormalizedUser } from 'baileys';
import qrcode from 'qrcode-terminal';
import pino from 'pino';
import { ingestMessage, ingestContacts, ingestChats } from './ingest.js';

const logger = pino({ level: process.env.LOG_LEVEL ?? 'warn' });

export async function startWhatsApp(db, authDir, status) {
  mkdirSync(authDir, { recursive: true, mode: 0o700 });
  const { state, saveCreds } = await useMultiFileAuthState(authDir);
  const { version } = await fetchLatestWaWebVersion().catch(() => ({}));
  const sock = makeWASocket({
    auth: state,
    logger,
    ...(version && { version }),
    browser: Browsers.macOS('Desktop'),
    markOnlineOnConnect: false, // le téléphone continue de recevoir les notifications
    syncFullHistory: true,
    shouldSyncHistoryMessage: () => true,
  });

  // Liaison par code si PAIRING_NUMBER est défini (ex. 33612345678), sinon par QR code
  const phone = process.env.PAIRING_NUMBER?.replace(/\D/g, '');
  let pairingAsked = false;

  const safe = (fn) => (arg) => { try { fn(arg); } catch (e) { logger.error({ err: e.message }, 'ingestion'); } };
  sock.ev.on('creds.update', saveCreds);
  sock.ev.on('messaging-history.set', safe(({ chats, contacts, messages, lidPnMappings }) => {
    for (const m of lidPnMappings ?? []) db.saveLid(jidNormalizedUser(m.lid), jidNormalizedUser(m.pn));
    ingestContacts(db, contacts);
    ingestChats(db, chats);
    messages.forEach((m) => ingestMessage(db, m));
    console.log(`Historique reçu : ${messages.length} messages`);
  }));
  sock.ev.on('messages.upsert', safe(({ messages }) => messages.forEach((m) => ingestMessage(db, m))));
  sock.ev.on('messages.delete', safe((d) => {
    if (d.all) db.deleteChat(d.jid);
    else d.keys.forEach((k) => db.deleteMessage(jidNormalizedUser(k.remoteJid), k.id));
  }));
  sock.ev.on('lid-mapping.update', safe((m) => db.saveLid(jidNormalizedUser(m.lid), jidNormalizedUser(m.pn))));
  for (const e of ['contacts.upsert', 'contacts.update']) sock.ev.on(e, safe((c) => ingestContacts(db, c)));
  for (const e of ['chats.upsert', 'chats.update']) sock.ev.on(e, safe((c) => ingestChats(db, c)));
  for (const e of ['groups.upsert', 'groups.update']) sock.ev.on(e, safe((g) => g.forEach((x) => x.id && x.subject && db.saveName(x.id, x.subject))));

  sock.ev.on('connection.update', async ({ connection, lastDisconnect, qr }) => {
    if (qr && phone) {
      if (!pairingAsked) {
        pairingAsked = true;
        try {
          console.log(`Code de liaison : ${await sock.requestPairingCode(phone)}`);
        } catch (e) { logger.error({ err: e.message }, 'code de liaison'); }
      }
    } else if (qr) {
      console.log('\nWhatsApp > Appareils connectés > Connecter un appareil, puis scannez :');
      qrcode.generate(qr, { small: true });
    }
    if (connection === 'open') {
      status.connected = true;
      for (const id of [sock.user.id, sock.user.lid]) if (id) db.saveMe(jidNormalizedUser(id));
      if (sock.user.lid) db.saveLid(jidNormalizedUser(sock.user.lid), jidNormalizedUser(sock.user.id));
      console.log('Connecté à WhatsApp.');
      try {
        for (const g of Object.values(await sock.groupFetchAllParticipating())) db.saveName(g.id, g.subject);
      } catch (e) { logger.warn({ err: e.message }, 'noms des groupes'); }
    }
    if (connection === 'close') {
      status.connected = false;
      const code = lastDisconnect?.error?.output?.statusCode;
      if (code === DisconnectReason.loggedOut || code === DisconnectReason.connectionReplaced) {
        console.error(`Session fermée par WhatsApp (code ${code}). Voir le README, section Dépannage.`);
        return; // pas de reconnexion automatique
      }
      setTimeout(() => startWhatsApp(db, authDir, status).catch((e) => console.error(e.message)), 5000);
    }
  });
}
