import app from './app.js';
import { tick, recover, closeClients } from './engine.js';
import { backup } from './backup.js';

const port = Number(process.env.PORT) || 3000;
const safeBackup = () => { try { backup(); } catch (e) { console.error('[backup]', e); } };
recover();
safeBackup();
let running = null;
const jobs = [setInterval(() => { running ??= tick().finally(() => { running = null; }); }, 3000), setInterval(safeBackup, 36e5)];
const server = app.listen(port, (err) => { if (err) throw err; console.log(`Prosa em http://localhost:${port}`); });

// Ao publicar versão nova, termina os envios em andamento antes de sair.
let stopping = false;
for (const sig of ['SIGTERM', 'SIGINT']) process.on(sig, async () => {
  if (stopping) return;
  stopping = true;
  jobs.forEach(clearInterval);
  setTimeout(() => process.exit(0), 25000).unref();
  const closed = new Promise((r) => server.close(r));
  closeClients();
  await Promise.all([closed, running]);
  process.exit(0);
});
