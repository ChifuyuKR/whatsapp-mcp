import { normalizeMessageContent, getContentType, jidNormalizedUser, proto } from 'baileys';

const REVOKE = proto.Message.ProtocolMessage.Type.REVOKE;
const EDIT = proto.Message.ProtocolMessage.Type.MESSAGE_EDIT;
const ignored = (jid) => !jid || jid === 'status@broadcast' || jid.endsWith('@newsletter') || jid.endsWith('@broadcast');

const textOf = (c) => c.conversation ?? c.extendedTextMessage?.text ?? c.imageMessage?.caption ??
  c.videoMessage?.caption ?? c.documentMessage?.caption ?? c.documentMessage?.fileName ??
  c.pollCreationMessage?.name ?? c.pollCreationMessageV3?.name ?? '';

const TYPES = {
  conversation: 'texte', extendedTextMessage: 'texte', imageMessage: 'image', videoMessage: 'vidéo',
  audioMessage: 'audio', documentMessage: 'document', stickerMessage: 'sticker', contactMessage: 'contact',
  locationMessage: 'position', pollCreationMessage: 'sondage', pollCreationMessageV3: 'sondage',
};

export function ingestMessage(db, msg) {
  const key = msg.key ?? {};
  if (ignored(key.remoteJid)) return;
  const chat = jidNormalizedUser(key.remoteJid);
  const sender = key.participant ? jidNormalizedUser(key.participant) : null;

  // Correspondances lid <-> numéro transmises avec le message
  for (const [a, b] of [[chat, key.remoteJidAlt], [sender, key.participantAlt]]) {
    if (!a || !b) continue;
    const alt = jidNormalizedUser(b);
    if (a.endsWith('@lid') && alt.endsWith('@s.whatsapp.net')) db.saveLid(a, alt);
    if (alt.endsWith('@lid') && a.endsWith('@s.whatsapp.net')) db.saveLid(alt, a);
  }

  // Les messages à vue unique ne sont jamais stockés
  const raw = msg.message;
  if (!raw || raw.viewOnceMessage || raw.viewOnceMessageV2 || raw.viewOnceMessageV2Extension) return;
  const content = normalizeMessageContent(raw);
  if (!content) return;

  const p = content.protocolMessage;
  if (p) {
    if (p.type === REVOKE) db.deleteMessage(chat, p.key.id);
    if (p.type === EDIT) db.editMessage(chat, p.key.id, textOf(normalizeMessageContent(p.editedMessage) ?? {}));
    return;
  }

  const type = TYPES[getContentType(content)];
  if (!type || content.imageMessage?.viewOnce || content.videoMessage?.viewOnce || content.audioMessage?.viewOnce) return;
  const person = sender ?? (key.fromMe ? null : chat);
  if (person && msg.pushName && !key.fromMe) db.saveName(person, null, msg.pushName);
  db.saveMessage({ chat, id: key.id, fromMe: key.fromMe, sender, ts: Number(msg.messageTimestamp), type, text: textOf(content) });
}

export function ingestContacts(db, contacts = []) {
  for (const c of contacts) {
    if (!c.id) continue;
    const id = jidNormalizedUser(c.id);
    if (c.lid && c.phoneNumber) db.saveLid(jidNormalizedUser(c.lid), jidNormalizedUser(c.phoneNumber));
    if (c.name || c.notify || c.verifiedName) db.saveName(id, c.name, c.notify ?? c.verifiedName);
  }
}

export function ingestChats(db, chats = []) {
  for (const c of chats) {
    if (ignored(c.id)) continue;
    const id = jidNormalizedUser(c.id);
    if (c.name) db.saveName(id, c.name);
    if (typeof c.archived === 'boolean') db.setArchived(id, c.archived);
  }
}
