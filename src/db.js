import { DatabaseSync } from 'node:sqlite';

// Les discussions peuvent arriver sous un identifiant "lid" ou sous le numéro : on les fusionne.
const CANON = (col) => `COALESCE((SELECT pn FROM lids WHERE lid = ${col}), ${col})`;

export function openDb(file) {
  const db = new DatabaseSync(file);
  db.exec(`
    PRAGMA journal_mode = WAL;
    CREATE TABLE IF NOT EXISTS messages (
      chat TEXT, id TEXT, from_me INTEGER, sender TEXT, ts INTEGER, type TEXT, text TEXT,
      PRIMARY KEY (chat, id));
    CREATE INDEX IF NOT EXISTS messages_ts ON messages (ts);
    CREATE TABLE IF NOT EXISTS names (jid TEXT PRIMARY KEY, saved TEXT, push TEXT);
    CREATE TABLE IF NOT EXISTS chats (jid TEXT PRIMARY KEY, archived INTEGER DEFAULT 0);
    CREATE TABLE IF NOT EXISTS lids (lid TEXT PRIMARY KEY, pn TEXT);
    CREATE TABLE IF NOT EXISTS me (jid TEXT PRIMARY KEY);
  `);
  const run = (sql, ...p) => db.prepare(sql).run(...p);
  const all = (sql, ...p) => db.prepare(sql).all(...p);

  const nameOf = (jid) => {
    const r = db.prepare(`SELECT saved, push FROM names WHERE ${CANON('jid')} = ?
      ORDER BY saved IS NULL, push IS NULL LIMIT 1`).get(jid);
    return r?.saved || r?.push || jid.split('@')[0];
  };
  const canon = (jid) => db.prepare('SELECT pn FROM lids WHERE lid = ?').get(jid)?.pn ?? jid;
  const fmt = (ts) => new Date(ts * 1000).toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'short' });
  const view = (m) => ({
    date: fmt(m.ts),
    discussion: nameOf(m.chat_id),
    discussion_id: m.chat_id,
    auteur: m.from_me ? 'moi' : nameOf(canon(m.sender || m.chat_id)),
    type: m.type,
    texte: m.text,
  });
  const SELECT = `SELECT ${CANON('chat')} AS chat_id, from_me, sender, ts, type, text FROM messages`;
  const since = (days) => Math.floor(Date.now() / 1000) - days * 86400;

  return {
    close: () => db.close(),
    saveMessage: (m) => run(`INSERT INTO messages VALUES (?,?,?,?,?,?,?)
      ON CONFLICT (chat, id) DO UPDATE SET ts = excluded.ts, type = excluded.type, text = excluded.text`,
      m.chat, m.id, m.fromMe ? 1 : 0, m.sender ?? null, m.ts, m.type, m.text),
    editMessage: (chat, id, text) => run('UPDATE messages SET text = ? WHERE id = ? AND ' + CANON('chat') + ' = ?', text, id, canon(chat)),
    deleteMessage: (chat, id) => run('DELETE FROM messages WHERE id = ? AND ' + CANON('chat') + ' = ?', id, canon(chat)),
    deleteChat: (chat) => run('DELETE FROM messages WHERE ' + CANON('chat') + ' = ?', canon(chat)),
    saveName: (jid, saved, push) => run(`INSERT INTO names VALUES (?,?,?)
      ON CONFLICT (jid) DO UPDATE SET saved = COALESCE(excluded.saved, saved), push = COALESCE(excluded.push, push)`,
      jid, saved ?? null, push ?? null),
    setArchived: (jid, archived) => run(`INSERT INTO chats VALUES (?,?)
      ON CONFLICT (jid) DO UPDATE SET archived = excluded.archived`, jid, archived ? 1 : 0),
    saveLid: (lid, pn) => run('INSERT OR REPLACE INTO lids VALUES (?,?)', lid, pn),
    saveMe: (jid) => run('INSERT OR IGNORE INTO me VALUES (?)', jid),

    listChats: ({ query = '', limit = 30 }) => all(`SELECT ${CANON('chat')} AS cid, MAX(ts) AS ts, COUNT(*) AS n
        FROM messages GROUP BY cid ORDER BY ts DESC`)
      .map((c) => ({ discussion_id: c.cid, nom: nameOf(c.cid), dernier_message: fmt(c.ts), messages_stockes: c.n }))
      .filter((c) => c.nom.toLowerCase().includes(query.toLowerCase()))
      .slice(0, limit),
    readChat: ({ chatId, limit = 50, days = 3650 }) =>
      all(`${SELECT} WHERE ${CANON('chat')} = ? AND ts >= ? ORDER BY ts DESC LIMIT ?`, canon(chatId), since(days), limit)
        .reverse().map(view),
    search: ({ query, days = 3650, limit = 30 }) =>
      all(`${SELECT} WHERE text LIKE ? ESCAPE '\\' AND ts >= ? ORDER BY ts DESC LIMIT ?`,
        `%${query.replace(/[\\%_]/g, '\\$&')}%`, since(days), limit).map(view),
    notes: ({ days = 30, limit = 100 }) =>
      all(`${SELECT} WHERE ${CANON('chat')} IN (SELECT ${CANON('jid')} FROM me) AND ts >= ? ORDER BY ts DESC LIMIT ?`,
        since(days), limit).reverse().map(view),
    unanswered: ({ days = 14, minHours = 12, limit = 30 }) =>
      all(`WITH m AS (${SELECT}), last AS (
             SELECT *, ROW_NUMBER() OVER (PARTITION BY chat_id ORDER BY ts DESC, from_me DESC) AS rn FROM m)
           SELECT * FROM last WHERE rn = 1 AND from_me = 0
             AND (chat_id LIKE '%@s.whatsapp.net' OR chat_id LIKE '%@lid')
             AND ts >= ? AND ts <= ?
             AND chat_id NOT IN (SELECT ${CANON('jid')} FROM me)
             AND chat_id NOT IN (SELECT ${CANON('jid')} FROM chats WHERE archived = 1)
           ORDER BY ts DESC LIMIT ?`,
        since(days), since(minHours / 24), limit).map(view),
  };
}
