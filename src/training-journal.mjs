// Local append-only journals. Serialize short writes from independent agents without reading old Markdown.
import { createHash } from 'node:crypto';
import { appendFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const results = fileURLToPath(new URL('../results/', import.meta.url));
const line = value => String(value).replace(/[\r\n]+/g, ' ').trim();

export async function journal({ title, details, next, key }, dir = results) {
  if (!title || !details || !next) throw new Error('训练记录缺少内容');
  const { DatabaseSync } = await import('node:sqlite');
  mkdirSync(dir, { recursive: true });
  const settings = join(dir, 'journal.json');
  const cfg = existsSync(settings) ? JSON.parse(readFileSync(settings, 'utf8')) : {};
  const log = join(dir, 'TRAINING.md');
  const handoff = resolve(dir, cfg.handoff ?? 'HANDOFF.md');
  if (!handoff.toLowerCase().endsWith('.md') || log.toLowerCase() === handoff.toLowerCase()) {
    throw new Error('交接路径无效');
  }
  const id = createHash('sha256').update(key ?? JSON.stringify([title, details, next])).digest('hex');
  const stamp = new Date().toLocaleString('sv-SE', { timeZone: 'Asia/Shanghai' });
  const prefix = '\n- ' + stamp + '　' + line(title) + '　';
  const db = new DatabaseSync(join(dir, 'journal.sqlite3'));
  try {
    db.exec('PRAGMA busy_timeout=10000; CREATE TABLE IF NOT EXISTS entries (id TEXT, path TEXT, PRIMARY KEY(id,path))');
    const claim = db.prepare('INSERT OR IGNORE INTO entries VALUES (?, ?)');
    for (const [path, body] of [[log, details], [handoff, next]]) {
      mkdirSync(dirname(path), { recursive: true });
      // A failed handoff may be retried without duplicating the training note.
      db.exec('BEGIN IMMEDIATE');
      if (claim.run(id, path).changes) appendFileSync(path, prefix + line(body) + '\n', 'utf8');
      db.exec('COMMIT');
    }
  } finally {
    db.close();
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await journal(JSON.parse(readFileSync(0, 'utf8')));
}
