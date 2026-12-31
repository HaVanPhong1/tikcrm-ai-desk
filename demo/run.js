import fs from 'node:fs';
import path from 'node:path';
import { loadConfig, ROOT } from '../src/config.js';
import { accountOf } from '../src/accounts.js';
import { startApp, runUntilStopped } from '../src/app.js';
import { startMock, mockAI, DEMO_TOKEN, DEMO_TOKEN2 } from './mock-tikcrm.js';

const dataDir = path.join(ROOT, 'data-demo');
fs.rmSync(dataDir, { recursive: true, force: true });
const mock = await startMock(3902);
// Hai khách chờ lâu, để thấy hạn 24 giờ
mock.addOld(2); [['90', 30, 'Do you have this in navy?'], ['91', 20, 'Can I still order for the weekend?']].forEach(([id, hours, content]) => Object.assign(mock.convs.get(id).messages.at(-1), { create_time: Math.floor(Date.now() / 1000) - hours * 3600, content: JSON.stringify({ content }) }));
// Cấu hình demo cố định, không đọc .env: chắc chắn không chạm tới TikCRM thật
const cfg = { ...loadConfig({ TIKCRM_ACCESS_TOKEN: DEMO_TOKEN, TIKCRM_API_BASE: 'http://127.0.0.1:3902/api/v1', TIKCRM_WS_URL: 'http://127.0.0.1:3902', PORT: '3901', DATA_DIR: dataDir }), demo: true, botWaitMs: 0 };
const app = await startApp(cfg, { mockAI });
app.accounts.remember(accountOf(DEMO_TOKEN2)); app.accounts.changed();
app.engine.updateSettings({ debounceSec: 3, shopModes: { 7003: 'auto' } });
runUntilStopped(app);
console.log('Bản demo (dữ liệu giả): http://localhost:3901');

const script = [
  ['101', 'Hi there'], ['101', 'Where is my order? I need it for a party'],
  ['103', 'Hola, ¿dónde está mi pedido?'],
  ['102', 'The blazer came broken, a button is missing. I want a refund'],
  ['105', 'Do you ship to Texas?'],
  ['104', { product_id: '9002' }, 'PRODUCT_CARD'], ['104', 'What sizes do you have?'],
];
let i = 0;
const tick = () => { if (i < script.length) { const [id, c, type] = script[i++]; mock.buyer(id, c, type); if (id === '105') mock.robot(id, 'Yes, we ship to Texas and all other US states.', { live: true }); setTimeout(tick, i === 1 || i === 5 ? 1200 : 3500); } };
setTimeout(tick, 4000);
setTimeout(() => mock.robot('103'), 3000); // tin tự động của TikTok, để xem nhãn Bot
