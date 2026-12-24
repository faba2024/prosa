// Cópia diária e consistente do banco, dentro de DATA_DIR/backups. Guarda as 7 mais novas.
import { mkdirSync, readdirSync, renameSync, rmSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { DATA_DIR, run } from './db.js';
export const BACKUPS = join(DATA_DIR, 'backups');
export function backup(date = new Date()) {
  const file = join(BACKUPS, `prosa-${date.toISOString().slice(0, 10)}.db`), tmp = `${file}.tmp`;
  if (existsSync(file)) return file;
  mkdirSync(BACKUPS, { recursive: true });
  rmSync(tmp, { force: true });
  run('VACUUM INTO ?', tmp);
  renameSync(tmp, file); // só ganha o nome final quando está completa
  for (const f of readdirSync(BACKUPS).filter((x) => /^prosa-[\d-]+\.db$/.test(x)).sort().slice(0, -7)) rmSync(join(BACKUPS, f));
  return file;
}
