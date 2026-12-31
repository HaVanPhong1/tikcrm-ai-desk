import { AI } from './ai.js';
import { Accounts } from './accounts.js';
import { createServer } from './server.js';

export async function startApp(cfg, { mockAI, minGapMs } = {}) {
  const accounts = new Accounts({ cfg, ai: new AI(cfg.dataDir, cfg.ai, mockAI), minGapMs });
  const server = createServer(accounts, cfg.port);
  await new Promise((ok, bad) => server.once('error', bad).listen(cfg.port, '127.0.0.1', ok));
  accounts.start();
  return { accounts, get engine() { return accounts.engine; }, server, stop() { accounts.stop(); server.closeAllConnections(); return new Promise((r) => server.close(r)); } };
}

export function runUntilStopped(app) {
  const bye = () => { app.accounts.stop(); process.exit(0); };
  process.on('SIGINT', bye); process.on('SIGTERM', bye);
}
