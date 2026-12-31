import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function readEnvFile(file) {
  const out = {};
  if (!fs.existsSync(file)) return out;
  for (const line of fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z_]+)\s*=\s*(.*?)\s*$/);
    if (m) out[m[1]] = m[2].replace(/^(['"])(.*)\1$/, '$2');
  }
  return out;
}

export function loadConfig(env = { ...readEnvFile(path.join(ROOT, '.env')), ...process.env }) {
  const apiBase = (env.TIKCRM_API_BASE || 'https://chat-api.tikcrm.net/api/v1').replace(/\/+$/, '');
  return {
    port: Number(env.PORT) || 3900,
    dataDir: env.DATA_DIR || path.join(ROOT, 'data'),
    demo: false,
    tikcrm: {
      token: env.TIKCRM_ACCESS_TOKEN || '',
      apiBase,
      // Trang quản lý đơn của TikCRM (apps.tikcrm.net), cùng token: yêu cầu hoàn và hành trình đơn
      manageBase: (env.TIKCRM_MANAGE_BASE || apiBase.replace('//chat-api.', '//api.').replace(/\/v1$/, '/v2')).replace(/\/+$/, ''),
      wsUrl: env.TIKCRM_WS_URL || 'wss://chat-ws.tikcrm.net',
      authPrefix: env.TIKCRM_AUTH_PREFIX || '',
    },
    ai: {
      provider: (env.AI_PROVIDER || 'anthropic').toLowerCase(),
      key: env.AI_API_KEY || '',
      model: env.AI_MODEL || 'claude-haiku-5-5',
      baseUrl: (env.AI_BASE_URL || '').replace(/\/+$/, ''),
    },
    botWaitMs: 30_000,        // nhường bot: đợi bot của TikCRM chừng này rồi mới soạn (bot thường trả lời trong 26 giây)
    catchUpMs: 60_000,        // đọc danh sách hội thoại (1 request), phòng khi Socket.IO sót tin
    syncMs: 5 * 60_000,       // nhịp kéo tin từ TikTok về TikCRM; 0 = tắt
    syncAllMs: 6 * 3_600_000, // thử lại cả những shop TikTok đang từ chối
    maxAutoAgeMs: 7 * 86_400_000, // tự gửi cho cả khách đang chờ, tin cũ hơn mức này thì không
    alert: { url: 'https://ntfy.sh', waitMs: 20_000, retryMs: 60_000 }, // báo ra điện thoại: gộp tin trong 20 giây
    maxAutoPerHour: 15,         // chặn vòng lặp bot trong một hội thoại
  };
}
