import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import { ROOT } from './config.js';
import { UserError } from './engine.js';
import { AIError } from './ai.js';

const FILES = { '/': ['index.html', 'text/html'], '/app.js': ['app.js', 'text/javascript'], '/ui.js': ['ui.js', 'text/javascript'], '/care.js': ['care.js', 'text/javascript'], '/report.js': ['report.js', 'text/javascript'], '/style.css': ['style.css', 'text/css'] };

async function readBody(req) {
  if (!/^application\/json/.test(req.headers['content-type'] || '')) throw new UserError('Cần application/json', 415);
  let s = '';
  for await (const chunk of req) { s += chunk; if (s.length > 1_000_000) throw new UserError('Dữ liệu quá lớn', 413); }
  try { return JSON.parse(s || '{}') || {}; } catch { throw new UserError('JSON không hợp lệ'); }
}

// Mã cố định của tiện ích trong thư mục tien-ich (sinh từ "key" trong manifest.json)
export const EXTENSION = 'chrome-extension://oeoeebpjkdaeciajccpimpeboaokkldb';

export function createServer(accounts, port) {
  const clients = new Set();
  accounts.on('push', (event, data) => { const line = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`; for (const r of clients) r.write(line); });
  const beat = setInterval(() => { for (const r of clients) r.write(': ping\n\n'); }, 25_000);

  const server = http.createServer(async (req, res) => {
    const json = (code, body) => { res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(body)); };
    try {
      // Chỉ phục vụ đúng máy này: chặn trang web khác gọi lén vào localhost
      const hosts = [`localhost:${port}`, `127.0.0.1:${port}`];
      if (!hosts.includes(req.headers.host)) return json(403, { error: 'Host không hợp lệ' });
      const { pathname, searchParams } = new URL(req.url, 'http://x');
      // Chỉ tiện ích được báo token, và nó chỉ được gọi đúng đường này
      if (pathname === '/api/accounts/web') {
        if (req.headers.origin !== EXTENSION || req.method !== 'POST') return json(403, { error: 'Origin không hợp lệ' });
        await accounts.fromWeb((await readBody(req)).token);
        return json(200, { ok: true });
      }
      if (req.headers.origin && !hosts.some((h) => req.headers.origin === `http://${h}`)) return json(403, { error: 'Origin không hợp lệ' });

      if (req.method === 'GET' && FILES[pathname]) {
        const [f, type] = FILES[pathname];
        res.writeHead(200, { 'Content-Type': `${type}; charset=utf-8`, 'Cache-Control': 'no-cache', 'Referrer-Policy': 'no-referrer', 'X-Content-Type-Options': 'nosniff',
          'Content-Security-Policy': "default-src 'self'; img-src 'self' https: data:; frame-ancestors 'none'" });
        return res.end(await fs.readFile(path.join(ROOT, 'public', f)));
      }
      if (req.method === 'GET' && pathname === '/api/events') {
        res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', Connection: 'keep-alive' });
        res.write(`event: snapshot\ndata: ${JSON.stringify(accounts.snapshot())}\n\n`);
        clients.add(res); req.on('close', () => clients.delete(res));
        return;
      }
      const acc = pathname.match(/^\/api\/accounts\/(switch|add|remove|follow)$/);
      if (acc && req.method === 'POST') {
        const b = await readBody(req);
        if (acc[1] === 'switch') await accounts.switchTo(String(b.id || ''));
        else if (acc[1] === 'add') await accounts.add(b.token);
        else if (acc[1] === 'remove') await accounts.remove(String(b.id || ''));
        else await accounts.setFollow(b.on === true);
        return json(200, accounts.public());
      }
      if (req.method === 'POST' && pathname === '/api/alert') { const b = await readBody(req); return json(200, accounts.alert.set({ on: b.on, renew: b.renew })); }
      if (req.method === 'POST' && pathname === '/api/alert/test') {
        await readBody(req); if (!accounts.alert.s.on) throw new UserError('Bật báo ra điện thoại trước');
        try { await accounts.alert.send('Tin thử. Điện thoại đã nhận được báo từ app.'); } catch (e) { throw new UserError(e.message, 502); } return json(200, { ok: true });
      }
      // Trang còn mở của tài khoản cũ không được ghi hay gửi nhầm sang tài khoản vừa chuyển
      if (accounts.switching) return json(409, { error: 'Đang chuyển tài khoản, thử lại sau vài giây' });
      if (req.headers['x-account'] && req.headers['x-account'] !== accounts.s.active) return json(409, { error: 'App vừa chuyển sang tài khoản khác nên chưa làm việc này' });
      const engine = accounts.engine;
      const m = pathname.match(/^\/api\/conversations\/([^/]+)\/(messages|orders|products|draft|translate|vi|send|dismiss|care)$/);
      if (m) {
        const id = decodeURIComponent(m[1]), key = `${req.method} ${m[2]}`;
        if (key === 'GET messages') return json(200, { messages: await engine.history(id) });
        if (key === 'GET products') { const list = await engine.history(id); return json(200, { products: await engine.products(engine.store.convs.get(id), list.reverse()) }); }
        if (key === 'GET orders') return json(200, { orders: await engine.ordersOf(id) });
        if (req.method === 'POST') {
          const b = await readBody(req);
          if (m[2] === 'vi') return json(200, { vi: await engine.chatVi(id, b.id ? String(b.id) : '') });
          if (m[2] === 'translate') return json(200, await engine.translate(id, b.text));
          if (m[2] === 'draft') await engine.compose(id, { manual: true });
          else if (m[2] === 'send') await engine.send(id, b.text, { force: b.force === true });
          else if (m[2] === 'care') await engine.care(id, b);
          else if (m[2] === 'dismiss') engine.dismiss(id);
          else return json(405, { error: 'Sai phương thức' });
          return json(200, { ok: true });
        }
      }
      if (req.method === 'GET' && pathname === '/api/report') return json(200, engine.report(searchParams.get('days') === '30' ? 30 : 7));
      const a = pathname.match(/^\/api\/ai\/(models|test|save|forget)$/);
      if (a && req.method === 'POST') {
        const b = await readBody(req);
        if (a[1] === 'models') return json(200, await engine.ai.models(b));
        if (a[1] === 'test') return json(200, await engine.ai.test(b));
        const state = a[1] === 'save' ? engine.ai.save(b) : engine.ai.forget(b.id);
        engine.note('ok', state.ready ? `AI đang dùng: ${state.provider}, ${state.model}` : 'Chưa chọn AI');
        return json(200, state);
      }
      if (req.method === 'POST' && pathname === '/api/settings') return json(200, engine.updateSettings(await readBody(req)));
      if (req.method === 'POST' && pathname === '/api/shop-products') return json(200, await engine.shopProducts(String((await readBody(req)).shopId || '')));
      if (req.method === 'POST' && pathname === '/api/size-chart') { const b = await readBody(req); return json(200, await engine.sizeChart(String(b.shopId || ''), String(b.productId || ''), { read: b.read === true, chart: b.chart && typeof b.chart === 'object' ? b.chart : undefined })); }
      if (req.method === 'POST' && pathname === '/api/refresh') { await readBody(req); engine.syncNow().catch(() => {}); return json(200, { ok: true }); }
      json(404, { error: 'Không tìm thấy' });
    } catch (e) {
      if (!res.headersSent) json(e instanceof UserError ? e.code : e instanceof AIError ? 400 : 502, { error: e.message });
    }
  });
  server.on('close', () => clearInterval(beat));
  return server;
}
