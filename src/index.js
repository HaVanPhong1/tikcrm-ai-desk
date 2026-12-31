import { loadConfig } from './config.js';
import { startApp, runUntilStopped } from './app.js';


if (Number(process.versions.node.split('.')[0]) < 22) {
  console.error('Cần Node.js 22 trở lên (đang dùng ' + process.versions.node + '). Tải bản LTS tại https://nodejs.org');
  process.exit(1);
}

const cfg = loadConfig();
try {
  const app = await startApp(cfg);
  runUntilStopped(app);
  if (!app.engine.ai.ready) console.log('Chưa chọn AI: mở Cài đặt trong ứng dụng để nhập key.');
  console.log(`Mở http://localhost:${cfg.port}`);
} catch (e) {
  console.error(e.code === 'EADDRINUSE' ? `Cổng ${cfg.port} đang bận. Tắt bản đang chạy hoặc đổi PORT trong .env.` : e.message);
  process.exit(1);
}
