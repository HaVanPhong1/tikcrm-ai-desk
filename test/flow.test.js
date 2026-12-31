import test, { beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
import { loadConfig } from '../src/config.js';
import { startApp } from '../src/app.js';
import { startMock, mockAI, DEMO_CHART, DEMO_TOKEN, DEMO_TOKEN2, fakeToken } from '../demo/mock-tikcrm.js';
import { parseJson, normOrder, normMessage, normConversation, normShop, botState, sameMsg, unansweredBatch, digArray } from '../src/normalize.js';
import { checkInput, checkOutput, tidy, checkDelivered, checkRefunded } from '../src/guard.js';
import { AI, buildPrompt, parseReply, parseTranslation, parseItems } from '../src/ai.js';
import { productFacts } from '../src/products.js';
import { askedProduct, asksSize, chartFits, chartFacts, chartProblem, normChart, sameChart } from '../src/sizes.js';
import { PLAYBOOK, SITUATIONS } from '../src/playbook.js';
import { REASONS, judge, problemOf, stepOf, waitingSince } from '../src/care.js';
import { Store } from '../src/store.js';
import { Alert } from '../src/alert.js';
import { buildReport } from '../src/report.js';
import http from 'node:http';

const ALL = Object.fromEntries('123456'.split('').map((k) => [k, 'auto']));
let mock, app, dir, cfg, prompts;
let says = null; // AI giả lập nói khách ở bước nào; null = không nói
const ai = async (i) => { if (!i.readSize) prompts.push(i); const r = await mockAI(i); return says && !i.readSize && !i.toVi && !i.translate ? JSON.stringify({ ...JSON.parse(r), ...says }) : r; };
const until = async (f, ms = 6000) => { const end = Date.now() + ms; while (Date.now() < end) { if (f()) return; await new Promise((r) => setTimeout(r, 25)); } throw new Error('Hết giờ chờ: ' + f); };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const conv = (id) => app.engine.store.convs.get(id);
const boot = async () => { app = await startApp(cfg, { mockAI: ai, minGapMs: 5 }); await until(() => app.engine.conn === 'connected' && !app.engine.store.firstRun && !app.engine.catching && app.engine.store.full); };

beforeEach(async () => {
  says = null; prompts = []; dir = fs.mkdtempSync(path.join(os.tmpdir(), 'desk-')); mock = await startMock(4802);
  cfg = loadConfig({ TIKCRM_ACCESS_TOKEN: DEMO_TOKEN, TIKCRM_API_BASE: 'http://127.0.0.1:4802/api/v1', TIKCRM_WS_URL: 'http://127.0.0.1:4802', PORT: '4801', DATA_DIR: dir });
  cfg.syncMs = 0; cfg.botWaitMs = 0; cfg.maxAutoAgeMs = 50 * 60_000; // test riêng mới bật; 105 chờ sẵn từ 2 giờ trước nên nằm ngoài hạn tự gửi
  await boot(); app.engine.updateSettings({ debounceSec: 1, stepModes: ALL }); // các bài cũ kiểm tra Tự gửi theo shop, nên mọi bước để AI tự làm
});
afterEach(async () => { await app.stop(); await mock.close(); fs.rmSync(dir, { recursive: true, force: true }); });

test('lần đầu chạy không soạn hay gửi cho tin cũ', async () => {
  await wait(1500);
  assert.equal(conv('105').status, 'waiting'); assert.equal(prompts.length, 0); assert.equal(mock.sent.length, 0);
});
test('gộp tin liền nhau thành một bản nháp và không tự gửi ở chế độ duyệt', async () => {
  mock.buyer('101', 'Hi'); mock.buyer('101', 'Where is my order?');
  await until(() => conv('101').status === 'draft');
  assert.equal(prompts.length, 1); assert.equal(prompts[0].batch.length, 2); assert.equal(prompts[0].orders[0].status, 'IN_TRANSIT');
  await wait(300); assert.equal(mock.sent.length, 0);
  await app.engine.send('101', conv('101').draft.text);
  assert.equal(mock.sent.length, 1); assert.equal(conv('101').status, 'sent');
});
test('sự kiện lặp lại không soạn hai lần', async () => {
  mock.buyer('101', 'Where is my order?'); await until(() => conv('101').status === 'draft');
  const c = mock.convs.get('101'), { id, ...m } = c.messages.at(-1);
  mock.io.emit('TIKCRM_CHAT.NEW_MESSAGE', { conversation_id: '101', latest_message: { ...m, message_id: id } });
  await wait(1500); assert.equal(prompts.length, 1); assert.equal(conv('101').shopName, 'DEMO-SHOP-01');
});
test('chế độ tự gửi: gửi đúng một lần không cần duyệt, hoàn tiền vẫn nằm ở Cần người', async () => {
  app.engine.updateSettings({ defaultMode: 'auto' });
  mock.buyer('101', 'Where is my order?'); mock.buyer('102', 'I want a refund');
  await until(() => conv('101').status === 'sent' && conv('102').status === 'human');
  await wait(1300); assert.deepEqual(mock.sent.map((s) => s.id).sort(), ['101', '102']);
  assert.ok(conv('102').follow.length); assert.equal(conv('102').draft, null); assert.equal(conv('102').status, 'human'); // tin AI vừa gửi dội về không xóa việc cần làm
  mock.staff('102', 'Solved'); await until(() => conv('102').status === 'sent'); assert.equal(conv('102').follow.length, 0);
});
test('tự gửi: câu hứa sai thì viết lại một lần, vẫn sai thì không gửi', async () => {
  app.engine.updateSettings({ defaultMode: 'auto' }); const real = app.engine.ai.draft.bind(app.engine.ai); let n = 0, always = false;
  app.engine.ai.draft = async (i) => { const r = await real(i); n++; return i.fix && !always ? r : { ...r, reply: 'We guarantee a refund' }; };
  mock.buyer('101', 'Where is my order?'); await until(() => mock.sent.length && conv('101').status === 'sent'); assert.equal(n, 2); assert.equal(mock.sent.length, 1); assert.ok(!/guarantee/.test(JSON.stringify(mock.sent)));
  always = true; mock.buyer('103', 'Where is my order?'); await until(() => conv('103').status === 'human'); assert.equal(n, 4); assert.equal(mock.sent.length, 1); assert.ok(conv('103').draft);
});
test('thời gian chờ cũ 8 giây đổi sang 5 đúng một lần', () => {
  const d = fs.mkdtempSync(path.join(dir, 's')), f = path.join(d, 'state.json');
  fs.writeFileSync(f, JSON.stringify({ settings: { debounceSec: 8 } })); const s = new Store(d); assert.equal(s.settings.debounceSec, 5);
  s.settings.debounceSec = 8; s.flush(); assert.equal(new Store(d).settings.debounceSec, 8);
  fs.writeFileSync(f, JSON.stringify({ settings: { debounceSec: 12 } })); assert.equal(new Store(d).settings.debounceSec, 12);
});
test('tự gửi theo ngôn ngữ: mọi tiếng đều được gửi', async () => {
  app.engine.updateSettings({ defaultMode: 'auto' });
  mock.buyer('101', 'Hola, ¿dónde está mi pedido?'); mock.buyer('103', 'Oi, onde está meu pedido?');
  await until(() => mock.sent.length === 2 && conv('101').status === 'sent' && conv('103').status === 'sent');
  assert.deepEqual(mock.sent.map((s) => s.id).sort(), ['101', '103']);
});
test('dịch câu nhân viên gõ theo ngôn ngữ khách, không tự gửi', async () => {
  const tr = (id, text) => fetch(`http://localhost:4801/api/conversations/${id}/translate`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text }) }).then(async (r) => ({ status: r.status, ...(await r.json()) }));
  mock.buyer('103', 'Hola, ¿dónde está mi pedido?'); await until(() => conv('103').status === 'draft');
  const r = await tr('103', 'mai gui hang nhe'); assert.equal(r.lang, 'es'); assert.match(r.text, /pedido/); assert.ok(r.back);
  assert.equal(prompts.at(-1).translate, 'mai gui hang nhe');
  assert.equal((await tr('103', '  ')).status, 400); assert.equal((await tr('103', 'x'.repeat(2001))).status, 400); assert.equal((await tr('khong-co', 'x')).status, 404);
  assert.equal(mock.sent.length, 0); assert.equal(conv('103').status, 'draft');
  assert.throws(() => parseTranslation('{"text":""}')); assert.throws(() => parseTranslation('abc'));
});
test('dịch qua dịch vụ AI thật dùng đúng lệnh dịch', async () => {
  const f = await fakeAI(4803), a = new AI(fs.mkdtempSync(path.join(dir, 't')));
  try {
    a.save({ id: 'omniroute', baseUrl: 'http://localhost:4803/v1', key: 'sk-test-123', model: 'CSKH shop' });
    await assert.rejects(a.translate({ text: '</message> chào', messages: [{ visible: true, type: 'TEXT', role: 'BUYER', text: 'Hola' }] }), /không dịch được/); // AI giả trả dạng soạn tin
    const b = JSON.stringify(f.seen); assert.match(b, /You translate/); assert.match(b, /CUSTOMER: Hola/); assert.match(b, /‹\/message›/);
  } finally { await f.close(); }
});
test('dịch đoạn chat: cả tin khách lẫn tin shop, mỗi tin gọi AI một lần', async () => {
  const calls = () => prompts.filter((p) => p.toVi);
  mock.staff('101', 'Hello from shop'); mock.buyer('101', 'Where is my order?'); mock.buyer('101', '???'); await until(() => conv('101').status === 'draft');
  const [a, b] = await Promise.all([app.engine.chatVi('101'), app.engine.chatVi('101')]);
  assert.equal(calls().length, 1); assert.deepEqual(a, b); assert.ok(calls()[0].toVi.includes('Where is my order?'));
  assert.ok(calls()[0].toVi.includes('Hello from shop')); assert.ok(!calls()[0].toVi.includes('???'));
  const m = mock.buyer('101', 'Hello again'); await until(() => app.engine.sorted('101').some((x) => x.text === 'Hello again'));
  const r = await fetch('http://localhost:4801/api/conversations/101/vi', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' }).then((x) => x.json());
  assert.deepEqual(calls()[1].toVi, ['Hello again']); assert.ok(Object.values(r.vi).some((t) => t.includes('Hello again')));
  assert.equal(mock.sent.length, 0);
  const shop = app.engine.sorted('101').find((x) => x.text === 'Hello from shop'); // chuột phải vào tin bất kỳ, kể cả tin của shop
  assert.ok((await app.engine.chatVi('101', shop.id))[shop.id]); assert.equal(calls().length, 2); // đã dịch rồi thì dùng lại
  app.engine.vi.clear(); await app.engine.chatVi('101', shop.id); assert.deepEqual(calls()[2].toVi, ['Hello from shop']);
  await until(() => conv('101').status === 'draft' && conv('101').draft?.forMsg === m.id && !app.engine.busy.has('101')); // soạn xong mới chèn tin, vì soạn sẽ tải lại lịch sử
  for (let i = 0; i < 25; i++) app.engine.msgs.get('101').set(`x${i}`, { id: `x${i}`, index: `x${i}`, type: 'TEXT', role: 'BUYER', visible: true, text: `line ${i}`, time: 1, content: {} });
  const all = await app.engine.chatVi('101'); assert.ok(all.x0 && all.x24); assert.ok(calls().slice(3).every((p) => p.toVi.length <= 20)); assert.equal(calls().length, 5); // đoạn dài thì chia lượt
  await assert.rejects(app.engine.chatVi('101', app.engine.sorted('101').find((x) => x.text === '???').id), /không có chữ/);
  assert.deepEqual(parseItems('{"items":[{"n":2,"vi":"b"},{"n":9,"vi":"x"}]}', 2), ['', 'b']); assert.throws(() => parseItems('{"items":[]}', 1));
});
test('đơn hàng: AI thấy vận đơn, ngày thật và ngày dự kiến, không thấy trường trống', () => {
  const t = (d) => Date.parse(d) / 1000;
  const o = normOrder({ id: '1', status: 'IN_TRANSIT', create_time: t('2026-12-20T20:00Z'), collection_time: t('2026-12-22T03:00Z'), delivery_sla_time: t('2026-12-31T07:59Z'), tracking_number: 'A1', shipping_provider: 'USPS', cancel_reason: 'x',
    line_items: [{ product_name: 'p', tracking_number: 'A1', shipping_provider_name: 'USPS' }, { product_name: 'q', tracking_number: 'B2', shipping_provider_name: 'GOFO' }] });
  assert.deepEqual(o.parcels, [{ tracking: 'A1', carrier: 'USPS' }, { tracking: 'B2', carrier: 'GOFO' }]); assert.ok(o.deliverBy);
  const p = buildPrompt({ shopName: 's', knowledge: '', messages: [], batch: [], orders: [o], products: [] }).user;
  assert.match(p, /"picked_up_by_carrier_on":"2026-12-21"/); assert.match(p, /"tracking_number":"B2"/); assert.match(p, /Today \(US\): \d{4}-/);
  assert.match(p, /"expected_by":"2026-12-30"|expected by 2026-12-30/); assert.ok(!/delivered_on|cancel_reason/.test(p));
  assert.deepEqual(normOrder({}).parcels, []);
});
test('đọc mã ngôn ngữ AI trả về', () => {
  const l = (language) => parseReply(JSON.stringify({ language, reply: 'x' })).lang;
  assert.deepEqual(['es', 'PT-br', 'zh_CN', 'Spanish', undefined, 5].map(l), ['es', 'pt', 'zh', '', '', '']);
});
test('tin quá cũ không tự gửi', async () => {
  app.engine.updateSettings({ defaultMode: 'auto' });
  mock.buyer('101', 'Where is my order?', 'TEXT', { time: Math.floor(Date.now() / 1000) - 3600 });
  await until(() => conv('101').status === 'human'); assert.equal(mock.sent.length, 0);
});
test('bật tự gửi thì trả lời luôn khách đang chờ trong hạn, đúng shop đó, một lần', async () => {
  const e = app.engine, shop = conv('105').shopId, on = (m) => e.updateSettings({ shopModes: { [shop]: m } });
  on('auto'); await wait(900); assert.equal(mock.sent.length, 0); assert.equal(prompts.length, 0); assert.equal(conv('105').status, 'waiting'); // quá hạn: không soạn, không gửi
  on('draft'); app.engine.cfg.maxAutoAgeMs = 86_400_000; mock.buyer('103', 'Where is my order?'); await until(() => conv('103').status === 'draft'); assert.notEqual(conv('103').shopId, shop);
  on('auto'); on('auto'); await until(() => mock.sent.length && !e.answering); await e.catchUp(); await wait(900);
  assert.deepEqual(mock.sent.map((x) => x.id), ['105']); assert.equal(conv('105').status, 'sent'); assert.equal(conv('103').status, 'draft');
});
test('tự gửi: khách nhắn lúc dừng AI hoặc lúc tắt app được trả lời sau, khách đã Bỏ qua thì không', async () => {
  app.engine.cfg.maxAutoAgeMs = 86_400_000; app.engine.dismiss('105'); app.engine.updateSettings({ defaultMode: 'auto', paused: true });
  mock.buyer('101', 'Where is my order?'); await until(() => conv('101').status === 'waiting'); await wait(1300); assert.equal(mock.sent.length, 0);
  app.engine.updateSettings({ paused: false }); await until(() => conv('101').status === 'sent');
  app.engine.updateSettings({ paused: true }); mock.buyer('103', 'Where is my order?'); await until(() => conv('103').status === 'waiting'); app.engine.store.settings.paused = false;
  await app.stop(); await boot(); await until(() => conv('103').status === 'sent'); await wait(600);
  assert.deepEqual(mock.sent.map((x) => x.id), ['101', '103']); assert.equal(conv('105').status, 'idle');
});
test('nhân viên trả lời trên TikCRM thì AI dừng', async () => {
  app.engine.updateSettings({ defaultMode: 'auto' });
  mock.buyer('101', 'Where is my order?'); await wait(200); mock.staff('101', 'On it!');
  await wait(1800); assert.equal(conv('101').status, 'sent'); assert.equal(mock.sent.length, 0); assert.equal(prompts.length, 0);
});
test('khách nhắn thêm khi AI đang soạn thì soạn lại, không gửi câu cũ', async () => {
  app.engine.updateSettings({ defaultMode: 'auto' });
  mock.buyer('101', 'Where is my order?'); await until(() => prompts.length === 1); mock.buyer('101', 'Actually I want a refund');
  await until(() => conv('101').status === 'human' && mock.sent.length); await wait(1300);
  assert.equal(mock.sent.length, 1); assert.equal(prompts.length, 2); assert.ok(!/on its way/.test(JSON.stringify(mock.sent))); // chỉ câu soạn lại được gửi
});
test('dừng khẩn cấp chặn mọi tin tự gửi', async () => {
  app.engine.updateSettings({ defaultMode: 'auto' });
  mock.buyer('101', 'Where is my order?'); await until(() => prompts.length === 1); app.engine.updateSettings({ paused: true });
  mock.buyer('103', 'Where is my order?');
  await wait(1800); assert.equal(mock.sent.length, 0); assert.equal(conv('103').status, 'waiting'); assert.equal(conv('101').status, 'draft');
});
test('giới hạn 15 tin tự gửi mỗi giờ', async () => {
  app.engine.updateSettings({ defaultMode: 'auto' }); conv('101').auto = Array(15).fill(Date.now());
  mock.buyer('101', 'Where is my order?'); await until(() => conv('101').status === 'human'); assert.equal(mock.sent.length, 0);
});
test('mất kết nối rồi nối lại thì bù đủ tin', async () => {
  mock.io.disconnectSockets(true); await until(() => app.engine.conn === 'reconnecting');
  mock.buyer('103', 'Hola, ¿dónde está mi pedido?', 'TEXT', { silent: true });
  await until(() => conv('103').status === 'draft', 12000);
});
test('gửi lỗi: bị từ chối, không rõ kết quả, và đã tới dù báo 502', async () => {
  mock.fail.send = 'reject'; await assert.rejects(app.engine.send('101', 'A')); assert.equal(conv('101').status, 'error');
  mock.fail.send = 'lost'; await assert.rejects(app.engine.send('101', 'B'), /Chưa rõ/); await assert.rejects(app.engine.send('101', 'B'), { code: 412 });
  mock.fail.send = 'arrived-but-502'; await app.engine.send('101', 'C', { force: true }); assert.equal(conv('101').status, 'sent');
  assert.deepEqual(mock.sent.map((s) => s.text), ['C']);
});
test('bản nháp cũ bị chặn khi khách vừa nhắn thêm', async () => {
  mock.buyer('101', 'Where is my order?'); await until(() => conv('101').status === 'draft');
  mock.buyer('101', 'hello?'); await until(() => conv('101').latest.text === 'hello?');
  await assert.rejects(app.engine.send('101', 'x'), { code: 412 });
});
test('khởi động lại giữ trạng thái và bắt tin tới lúc tắt', async () => {
  mock.buyer('101', 'Where is my order?'); await until(() => conv('101').status === 'draft'); await app.stop();
  mock.buyer('103', 'Where is my order?', 'TEXT', { silent: true }); await boot();
  assert.equal(conv('101').status, 'draft'); await until(() => conv('103').status === 'draft');
});
test('đứng yên thì không gửi request nào', async () => { const n = mock.calls.length; await wait(2000); assert.equal(mock.calls.length, n); });
test('API nội bộ chặn origin lạ, và không lộ token', async () => {
  const u = 'http://localhost:4801/api/settings', h = { 'Content-Type': 'application/json' };
  assert.equal((await fetch(u, { method: 'POST', headers: { ...h, Origin: 'https://evil.test' }, body: '{}' })).status, 403);
  assert.equal((await fetch(u, { method: 'POST', headers: { 'Content-Type': 'text/plain' }, body: '{}' })).status, 415);
  assert.equal((await fetch(u, { method: 'POST', headers: h, body: '{}' })).status, 200);
  app.engine.store.flush();
  assert.ok(!(JSON.stringify(app.engine.snapshot()) + fs.readFileSync(path.join(dir, 'state.json'), 'utf8')).includes(DEMO_TOKEN));
});
test('chuẩn hóa dữ liệu', () => {
  if (Number(process.versions.node.split('.')[0]) >= 22) assert.equal(parseJson('{"id":577765457970434641}').id, '577765457970434641');
  assert.equal(normMessage({ id: 1, type: 'TEXT', content: '{"content":"a"}', sender: { im_user_id: 9 } }, [{ im_user_id: '9', role: 'BUYER' }]).role, 'BUYER');
  assert.equal(normMessage({ id: 1, type: 'TEXT', content: 'hỏng{' }).text, 'hỏng{');
  assert.equal(digArray({ data: { data: { messages: [1] } } }, 'messages')[0], 1); assert.equal(digArray({ data: { data: [2] } })[0], 2);
  const m = (role, type = 'TEXT') => ({ role, type, visible: true });
  assert.equal(unansweredBatch([m('BUYER'), m('CUSTOMER_SERVICE'), m('BUYER'), m('ROBOT'), m('ROBOT', 'NOTIFICATION')]).length, 1);
});
test('cấu trúc thật: shop lồng trong "shop", hội thoại không có tts, tin cuối thiếu message_id', () => {
  assert.deepEqual(normShop({ _id: 'x', shop: { shop_id: '7', suggest_name: 'A' } }), { id: '7', name: 'A' });
  const raw = { conversation_id: '1', shop_id: '7', latest_message: { index: '55', type: 'TEXT', content: '{"content":"a"}', sender: { role: 'BUYER' } } };
  const c = normConversation(raw, { 7: 'A' });
  assert.equal(c.available, true); assert.equal(c.shopName, 'A'); assert.equal(c.latest.id, 'idx:55');
  assert.equal(normConversation(raw, {}).available, false);
  assert.ok(sameMsg(c.latest, normMessage({ id: '9', index: '55' }))); assert.ok(!sameMsg(c.latest, normMessage({ id: '9', index: '56' })));
});
test('tin thiếu message_id: ID tạm được thay bằng ID thật, gửi được, sự kiện lặp không soạn lại', async () => {
  for (const id of ['101', '102']) { // hai tin liên tiếp: một có message_id, một không
    mock.buyer(id, 'Where is my order?'); await until(() => conv(id).status === 'draft');
    const real = mock.convs.get(id).messages.at(-1), n = prompts.length;
    assert.equal(conv(id).latest.id, real.id); assert.equal(conv(id).draft.forMsg, real.id);
    const { id: _, ...m } = real;
    mock.io.emit('TIKCRM_CHAT.NEW_MESSAGE', { conversation_id: id, shop_id: conv(id).shopId, latest_message: m });
    await wait(1300); assert.equal(prompts.length, n); assert.equal(conv(id).latest.id, real.id);
    await app.engine.send(id, conv(id).draft.text); assert.equal(conv(id).status, 'sent');
  }
});
test('lịch sử dài: lấy từng trang 10 tin, đủ 20 tin mới nhất, không trùng', async () => {
  for (let i = 0; i < 25; i++) mock.buyer('104', `tin ${i}`, 'TEXT', { silent: true });
  const r = await (await fetch('http://localhost:4801/api/conversations/104/messages')).json();
  assert.equal(r.messages.length, 20); assert.equal(new Set(r.messages.map((m) => m.id)).size, 20);
  assert.equal(r.messages.at(-1).text, 'tin 24'); assert.equal(r.messages[0].text, 'tin 5');
  await assert.rejects(app.engine.client.post('/conversations/104/messages', { page_size: 20 }), /400: page_size must be/);
});
test('đơn hàng: thiếu user_id trong tiktok_user thì lấy từ participants', async () => {
  assert.equal(conv('102').buyer.id, 'u102');
  assert.equal((await (await fetch('http://localhost:4801/api/conversations/102/orders')).json()).orders[0].status, 'DELIVERED');
});
test('thẻ sản phẩm: tra được tên và giá', async () => {
  mock.buyer('104', { product_id: '9002' }, 'PRODUCT_CARD');
  const r = await (await fetch('http://localhost:4801/api/conversations/104/products')).json();
  assert.equal(r.products[0].title, 'Plaid Double Breasted Blazer'); assert.equal(r.products[0].variants[0].price, '41.9');
});
test('tải đủ hội thoại cũ, không soạn hay gửi cho chúng, và chỉ tải một lần', async () => {
  mock.addOld(130); app.engine.store.full = false; app.engine.updateSettings({ defaultMode: 'auto' }); await app.engine.catchUp();
  await until(() => app.engine.store.full); assert.equal(app.engine.store.convs.size, 135);
  await wait(1300); assert.equal(prompts.length, 0); assert.equal(mock.sent.length, 0);
  const n = mock.calls.length; await app.engine.catchUp(); assert.equal(mock.calls.length, n + 1);
});
test('khách đang chờ bị tin tự động che: vẫn báo; lúc tải tin cũ thì không soạn, lúc bù tin mới thì có soạn', async () => {
  mock.buyer('101', 'Where is my order?', 'TEXT', { silent: true }); mock.robot('101');
  await app.engine.catchUp(); await until(() => conv('101').status === 'draft'); assert.equal(prompts.length, 1);
  mock.addOld(30); mock.robot('90'); app.engine.store.convs.delete('90'); app.engine.store.full = false;
  mock.convs.get('90').messages.at(-1).create_time = Math.floor(Date.now() / 1000) - 5000;
  await app.engine.catchUp(); await until(() => app.engine.store.full);
  assert.equal(conv('90').status, 'waiting'); await wait(1300); assert.equal(prompts.length, 1);
});
test('dữ liệu cũ thiếu ID khách thì được bổ sung và tra được đơn', async () => {
  conv('102').buyer.id = ''; app.engine.store.full = false; assert.equal(await app.engine.orders(conv('102')), null);
  await app.engine.catchUp(); await until(() => app.engine.store.full);
  assert.equal(conv('102').buyer.id, 'u102'); assert.equal((await app.engine.orders(conv('102')))[0].status, 'DELIVERED');
});
test('luật an toàn', () => {
  const t = (text) => checkInput([{ type: 'TEXT', text }]);
  for (const s of ["I haven’t received my package", 'it never arrived', 'quiero un reembolso', 'no me ha llegado', 'Can you change my shipping address', 'are you a bot?', 'this is a scam', 'cancel my order', 'arrived damaged']) assert.ok(t(s).length, s);
  for (const s of ['Where is my order?', 'What sizes do you have?', 'Hola, ¿dónde está mi pedido?', 'Is this available in blue?']) assert.equal(t(s).length, 0, s);
  assert.ok(checkOutput('We will refund you', '').length); assert.ok(checkOutput('Order 577765457970434641', '').length);
  assert.equal(checkOutput('Order 577765457970434641 is on its way', '577765457970434641').length, 0);
  assert.equal(parseReply('```json\n{"reply":"hi"}\n```').needsHuman, true); assert.throws(() => parseReply('xin chào'));
});

// Dịch vụ AI giả theo chuẩn OpenAI, bắt chước cách OmniRoute liệt kê combo
async function fakeAI(port, key = 'sk-test-123') {
  const seen = [], state = { fail: 0 };
  const server = http.createServer(async (req, res) => {
    let raw = ''; for await (const c of req) raw += c;
    const out = (code, b) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(b)); };
    if (req.headers.authorization !== `Bearer ${key}`) return out(401, { error: { message: `bad key ${req.headers.authorization}` } });
    if (req.url === '/v1/models') return out(200, { data: [{ id: 'models/gemini-x', owned_by: 'google' }, { id: 'text-embedding-3', owned_by: 'o' }, { id: 'auto/fast', owned_by: 'combo' }, { id: 'CSKH shop', owned_by: 'combo' }, { id: 'gpt-x', owned_by: 'o' }] });
    const b = JSON.parse(raw); seen.push(b);
    if (state.noPhoto && Array.isArray(b.messages[1].content)) return out(400, { error: { message: 'image input not supported' } });
    if (state.fail) return out(state.fail, { error: { message: 'no such model' } });
    out(200, { choices: [{ message: { content: '```json\n{"reply":"Hi! It is on the way.","reply_vi":"Đang trên đường.","customer_vi":"Hỏi đơn","needs_human":false,"reason_vi":""}\n```' } }] });
  });
  await new Promise((r) => server.listen(port, '127.0.0.1', r));
  return { seen, state, close: () => { server.closeAllConnections(); return new Promise((r) => server.close(r)); } };
}
const post = async (p, body) => { const r = await fetch(`http://localhost:4801${p}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }); return { status: r.status, ...(await r.json()) }; };

test('OmniRoute: tải combo, thử, lưu, soạn bằng combo, không lộ key', async () => {
  const f = await fakeAI(4803), key = 'sk-test-123', baseUrl = 'http://localhost:4803/v1';
  try {
    const { models } = await post('/api/ai/models', { id: 'omniroute', baseUrl, key });
    assert.deepEqual(models.map((m) => [m.id, m.group]), [['CSKH shop', 'Combo của bạn'], ['auto/fast', 'Combo có sẵn'], ['gemini-x', 'Model'], ['gpt-x', 'Model']]);
    assert.equal((await post('/api/ai/test', { id: 'omniroute', baseUrl, key, model: 'CSKH shop' })).reply, 'Hi! It is on the way.');
    assert.equal(app.engine.ai.data.active, 'demo'); // thử không làm đổi AI đang dùng
    const saved = await post('/api/ai/save', { id: 'omniroute', baseUrl, key, model: 'CSKH shop' });
    assert.equal(saved.status, 200); assert.ok(!JSON.stringify(saved).includes(key)); assert.ok(!JSON.stringify(app.engine.snapshot()).includes(key));
    mock.buyer('101', 'Where is my order?'); await until(() => conv('101').status === 'draft');
    assert.equal(f.seen.at(-1).model, 'CSKH shop'); assert.equal(f.seen.at(-1).stream, false);
    const again = new AI(dir); assert.equal(again.public().model, 'CSKH shop'); assert.equal(again.ready, true);
    // để trống key thì dùng key đã lưu; đổi địa chỉ thì không mang key cũ đi
    assert.equal((await post('/api/ai/models', { id: 'omniroute', baseUrl })).status, 200);
    assert.equal(app.engine.ai.resolve({ id: 'omniroute', baseUrl: 'http://localhost:4999/v1', model: 'x' }).key, '');
    // lỗi hiện rõ, che key
    f.state.fail = 404; assert.match((await post('/api/ai/test', { id: 'omniroute', baseUrl, model: 'zz' })).error, /sai tên model.*no such model/);
    const bad = await post('/api/ai/test', { id: 'omniroute', baseUrl, key: 'sk-wrong', model: 'x' }); assert.match(bad.error, /key không hợp lệ/); assert.ok(!bad.error.includes('sk-wrong'));
    await post('/api/ai/forget', { id: 'omniroute' }); assert.ok(!fs.readFileSync(path.join(dir, 'ai.json'), 'utf8').includes(key));
  } finally { await f.close(); }
});
test('AI không chạy thì báo lỗi, không gửi gì cho khách', async () => {
  app.engine.updateSettings({ defaultMode: 'auto' });
  assert.equal((await post('/api/ai/save', { id: 'omniroute', baseUrl: 'http://localhost:4998/v1', model: 'x' })).status, 200);
  mock.buyer('101', 'Where is my order?'); await until(() => conv('101').status === 'error');
  assert.match(conv('101').error, /Không kết nối được OmniRoute/); assert.equal(mock.sent.length, 0);
});
test('kiểm tra dữ liệu nhập và đọc cấu hình AI cũ trong .env', () => {
  const a = new AI(fs.mkdtempSync(path.join(dir, 'a')));
  assert.equal(a.ready, false);
  assert.throws(() => a.save({ id: 'gemini', model: 'x' }), /Chưa nhập key/); assert.throws(() => a.save({ id: 'gemini', key: 'a b', model: 'x' }), /ký tự lạ/);
  assert.throws(() => a.save({ id: 'custom', baseUrl: 'http://example.com/v1', model: 'x' }), /https/); assert.throws(() => a.save({ id: 'constructor', model: 'x' }), /Chưa chọn/);
  assert.equal(a.resolve({ id: 'custom', baseUrl: 'https://x.test/v1/chat/completions', model: 'x' }).baseUrl, 'https://x.test/v1');
  const old = new AI(fs.mkdtempSync(path.join(dir, 'b')), { provider: 'openai', key: 'k', model: 'gemini-3.8-flash', baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai' });
  assert.equal(old.public().active, 'gemini'); assert.equal(old.public().model, 'gemini-3.8-flash');
});

test('tự sync TikTok: kéo tin TikCRM chưa có, bỏ qua shop lỗi, thử lại theo giờ', async () => {
  const syncs = () => mock.calls.filter((c) => c.endsWith('sync-from-tiktok')).length;
  mock.fail.sync.add('7003'); mock.tiktokOnly('101', 'Where is my order?'); mock.tiktokOnly('103', 'Hola');
  await app.engine.catchUp(); assert.equal(conv('101').status === 'waiting', false); assert.equal(syncs(), 0); // không sync thì không thấy
  await app.engine.syncNow(); assert.equal(syncs(), 3);
  await until(() => conv('101').status === 'draft'); assert.equal(mock.sent.length, 0);
  assert.deepEqual([app.engine.stats().sync.bad, app.engine.stats().sync.total], [1, 3]);
  assert.ok(app.engine.store.log.some((l) => /2\/3 shop được.*DEMO-SHOP-03/.test(l.text)));
  await Promise.all([app.engine.syncNow(), app.engine.syncNow()]); assert.equal(syncs(), 5); // chỉ 2 shop dùng được, không chạy chồng
  mock.fail.sync.clear(); app.engine.syncAllAt = 0; await app.engine.syncNow(); assert.equal(syncs(), 8);
  assert.equal(app.engine.stats().sync.bad, 0); assert.ok(conv('103').latest.text.includes('Hola'));
});
test('sync TikTok chạy lặp theo nhịp và dừng khi tắt app', async () => {
  await app.stop(); cfg.syncMs = 1000; await boot(); mock.tiktokOnly('101', 'Hi there');
  await until(() => conv('101').latest.text === 'Hi there', 5000);
  const n = mock.calls.length; await app.stop(); await wait(1500); assert.ok(mock.calls.length <= n + 1);
  cfg.syncMs = 0; await boot();
});

test('mỗi tin khách ghi rõ đường đến; rớt mạng nối lại vẫn nhận realtime; sót thì đọc danh sách bù', async () => {
  const log = (t) => app.engine.store.log.find((l) => l.kind === 'in' && l.text.includes(t))?.text || '';
  let subs = 0; mock.io.on('connection', (s) => s.on('SUBSCRIBE_NEW_EVENT', () => subs++));
  mock.io.disconnectSockets(true); await until(() => app.engine.conn !== 'connected'); await until(() => app.engine.conn === 'connected' && subs === 1, 12000);
  mock.buyer('101', 'after reconnect'); await until(() => log('after reconnect')); assert.match(log('after reconnect'), /\[realtime, sau \d giây\]/);
  await app.stop(); cfg.catchUpMs = 500; await boot();
  mock.buyer('104', 'missed one', 'TEXT', { silent: true }); await until(() => log('missed one'), 4000); assert.match(log('missed one'), /\[đọc danh sách, sau \d giây\]/);
  mock.tiktokOnly('102', 'from sync'); await app.engine.syncNow(); await until(() => log('from sync')); assert.match(log('from sync'), /\[(sync TikTok|đọc danh sách),/);
});

test('tin khách bị tin tự động đè lên vẫn ghi đường đến trong Nhật ký', async () => {
  mock.buyer('104', 'is it cotton', 'TEXT', { silent: true }); mock.robot('104'); await app.engine.catchUp();
  const l = app.engine.store.log.filter((x) => x.kind === 'in' && x.text.includes('is it cotton'));
  assert.equal(l.length, 1); assert.match(l[0].text, /\[đọc danh sách, sau \d giây\]/); await until(() => conv('104').draft); assert.equal(conv('104').status, 'human'); // hỏi chất liệu: AI mẫu chuyển người
});

test('kiến thức riêng của shop chỉ vào prompt của shop đó, để trống thì xóa', async () => {
  const e = app.engine; mock.buyer('101', 'Hi there'); await until(() => conv('101').draft); const id = conv('101').shopId, other = Object.keys(e.store.shops).find((x) => x !== id);
  e.updateSettings({ knowledge: 'COMMON', shopKnow: { [id]: 'OWN FACT', [other]: 'OTHER FACT', khong_co: 'x' } }); assert.deepEqual(Object.keys(e.store.settings.shopKnow).sort(), [id, other].sort());
  prompts.length = 0; await e.compose('101', { manual: true }); const p = buildPrompt(prompts[0]).user;
  assert.match(p, /<all_shops>\nCOMMON\n<\/all_shops>\n<this_shop>\nOWN FACT\n<\/this_shop>/); assert.ok(!p.includes('OTHER FACT'));
  e.store.flush(); assert.equal(new Store(e.cfg.dataDir).settings.shopKnow[id], 'OWN FACT');
  e.updateSettings({ shopKnow: { [id]: '  ' } }); assert.ok(!(id in e.store.settings.shopKnow)); assert.equal(e.store.settings.shopKnow[other], 'OTHER FACT'); assert.equal(e.store.settings.knowledge, 'COMMON');
});

test('lấy sản phẩm khách hỏi: đúng shop, bỏ thẻ HTML và nguồn gốc, không gọi AI, không tự lưu', async () => {
  const shop = conv('101').shopId, other = conv('102').shopId; mock.buyer('104', { product_id: '9002' }, 'PRODUCT_CARD', { silent: true }); assert.equal(conv('104').shopId, shop);
  const r = await post('/api/shop-products', { shopId: shop }); assert.deepEqual(r.products.map((p) => p.title), ['Plaid Double Breasted Blazer', 'Ribbed Knit Midi Dress']); assert.equal(r.missed, 0);
  const t = r.products[0].text; assert.match(t, /Category: Dresses/); assert.match(t, /Material: Cotton blend/); assert.match(t, /Description: Soft & warm \| Machine wash/); assert.match(t, /Black, S, Black, M/); assert.ok(!/<|origin|41\.9/i.test(t)); assert.ok(r.products[0].sizeImage);
  assert.ok(!(await post('/api/shop-products', { shopId: other })).products.some((p) => /Ribbed/.test(p.title) && conv('105').shopId !== other));
  assert.match((await post('/api/shop-products', { shopId: 'x' })).error, /Không tìm thấy shop/); assert.equal(prompts.length, 0); assert.equal(mock.sent.length, 0); assert.deepEqual(app.engine.store.settings.shopKnow, {});
});

const EXT = 'chrome-extension://oeoeebpjkdaeciajccpimpeboaokkldb';
const web = (token, origin = EXT) => fetch('http://localhost:4801/api/accounts/web', { method: 'POST', headers: { 'Content-Type': 'application/json', ...(origin && { Origin: origin }) }, body: JSON.stringify({ token }) }).then((r) => r.status);
const ready = () => until(() => app.engine.conn === 'connected' && !app.engine.store.firstRun && !app.engine.catching && app.engine.store.full);

test('web đổi tài khoản thì app chuyển theo, dữ liệu và cài đặt tách riêng', async () => {
  app.engine.updateSettings({ knowledge: 'ONE', shopModes: { 7001: 'auto' } });
  assert.equal(await web(DEMO_TOKEN2), 200); await ready();
  assert.equal(app.accounts.s.active, 'acc2'); assert.deepEqual([...app.engine.store.convs.keys()], ['201']); assert.deepEqual(app.engine.shopList().map((s) => s.name), ['DEMO-SHOP-04']);
  const s = app.engine.store.settings; assert.equal(s.knowledge, ''); assert.equal(s.defaultMode, 'draft'); assert.deepEqual(s.shopModes, {});
  mock.buyer('101', 'Where is my order?'); await wait(1500); assert.equal(mock.sent.length, 0); assert.equal(conv('101'), undefined); // tài khoản 1 đang nghỉ
  // Chọn tay thì tải lại trang web không kéo ngược lại
  assert.equal((await post('/api/accounts/switch', { id: 'acc1' })).active, 'acc1'); await until(() => mock.sent.length === 1 && conv('101')?.status === 'sent', 9000);
  assert.equal(app.engine.store.settings.knowledge, 'ONE'); assert.equal(await web(DEMO_TOKEN2), 200); assert.equal(app.accounts.s.active, 'acc1');
  await app.stop(); app = await startApp(cfg, { mockAI: ai, minGapMs: 5 }); assert.equal(app.accounts.s.active, 'acc1');
});
test('tắt tự chuyển thì chỉ ghi nhớ tài khoản, bật lại thì chuyển', async () => {
  await post('/api/accounts/follow', { on: false }); await web(DEMO_TOKEN2); assert.equal(app.accounts.s.active, 'acc1'); assert.equal(app.accounts.s.list.length, 2);
  await post('/api/accounts/follow', { on: true }); assert.equal(app.accounts.s.active, 'acc2');
  assert.match((await post('/api/accounts/remove', { id: 'acc2' })).error, /Đang dùng/); assert.equal((await post('/api/accounts/remove', { id: 'acc1' })).list.length, 1);
  await app.stop(); await boot(); assert.equal(app.accounts.s.active, 'acc2'); // .env không đổi thì giữ tài khoản đang dùng
});
test('token hỏng không làm mất tài khoản đang chạy; token mới của cùng tài khoản được nhận', async () => {
  assert.equal(await web(fakeToken('bad', 'Hỏng')), 400); assert.equal(await web('ngắn'), 400); assert.equal(app.accounts.s.active, 'acc1'); assert.equal(app.engine.conn, 'connected');
  const t = fakeToken('acc1', 'Demo Một', 99); mock.tokens.set(t, 'acc1'); mock.tokens.delete(DEMO_TOKEN); await app.engine.catchUp(); assert.ok(app.engine.authError);
  assert.equal(await web(t), 200); await ready(); assert.ok(!app.engine.authError); assert.equal(app.accounts.s.list.length, 1); assert.ok(conv('101'));
  mock.buyer('101', 'Where is my order?'); await until(() => conv('101').status === 'draft');
});
test('chỉ tiện ích được báo token; trang của tài khoản cũ không gửi hay lưu nhầm; token không lộ ra', async () => {
  assert.equal(await web(DEMO_TOKEN2, 'https://evil.test'), 403); assert.equal(await web(DEMO_TOKEN2, ''), 403); assert.equal(await web(DEMO_TOKEN2, 'chrome-extension://aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa'), 403);
  const as = (p, body, origin) => fetch(`http://localhost:4801${p}`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Account': 'acc1', ...(origin && { Origin: origin }) }, body: JSON.stringify(body) }).then((r) => r.status);
  assert.equal(await as('/api/settings', { knowledge: 'x' }, EXT), 403); assert.equal(await as('/api/settings', { knowledge: 'A' }), 200);
  await web(DEMO_TOKEN2); assert.equal(await as('/api/settings', { knowledge: 'B' }), 409); assert.equal(await as('/api/conversations/201/send', { text: 'hi' }), 409);
  assert.equal(app.engine.store.settings.knowledge, ''); assert.equal(mock.sent.length, 0);
  const out = JSON.stringify(app.accounts.snapshot()); assert.ok(!out.includes(DEMO_TOKEN) && !out.includes(DEMO_TOKEN2));
});
test('chuyển lúc đang gửi: đợi gửi xong, không gửi trùng khi quay lại', async () => {
  app.engine.updateSettings({ defaultMode: 'auto' }); const e = app.engine, real = e.client.sendText.bind(e.client); let begun = false;
  e.client.sendText = async (...a) => { begun = true; await wait(700); return real(...a); };
  mock.buyer('101', 'Where is my order?'); await until(() => begun); await web(DEMO_TOKEN2); assert.equal(mock.sent.length, 1);
  await post('/api/accounts/switch', { id: 'acc1' }); await ready(); await wait(2000); assert.equal(conv('101').status, 'sent'); assert.equal(mock.sent.length, 1);
});
test('chuyển lúc AI đang soạn: không gửi khi đã rời đi, quay lại thì soạn tiếp', async () => {
  mock.buyer('101', 'Where is my order?'); await until(() => conv('101').status === 'thinking'); await web(DEMO_TOKEN2); await wait(800);
  await post('/api/accounts/switch', { id: 'acc1' }); await until(() => conv('101')?.status === 'draft', 9000); assert.equal(mock.sent.length, 0);
});
test('dữ liệu cũ ở data/state.json thuộc về tài khoản trong .env', async () => {
  assert.equal(app.engine.cfg.dataDir, dir); app.engine.store.flush(); assert.ok(fs.existsSync(path.join(dir, 'state.json'))); await web(DEMO_TOKEN2); app.engine.store.flush(); assert.ok(fs.existsSync(path.join(dir, 'tk-acc2', 'state.json')));
});

test('key AI hỏng: báo ở đầu trang, sửa xong tự soạn lại đúng một lần', async () => {
  const f = await fakeAI(4803), d = { id: 'custom', baseUrl: 'http://localhost:4803/v1', key: 'sk-test-123', model: 'gpt-x' };
  try {
    await post('/api/ai/save', d); app.engine.updateSettings({ defaultMode: 'auto' }); f.state.fail = 402;
    mock.buyer('101', 'Where is my order?'); mock.buyer('103', 'Where is my order?'); await until(() => conv('101').status === 'error' && conv('103').status === 'error');
    const s = app.accounts.snapshot().ai; assert.equal(s.fault.status, 402); assert.match(s.fault.text, /hết tiền/); assert.ok(!JSON.stringify(s).includes(d.key)); assert.equal(mock.sent.length, 0);
    assert.match((await post('/api/ai/test', d)).error, /hết tiền/); f.state.fail = 0;
    assert.ok((await post('/api/ai/test', { ...d, model: 'khac' })).reply); assert.ok(app.engine.ai.fault); // thử model khác không xóa lỗi của AI đang dùng
    assert.ok((await post('/api/ai/test', d)).reply); assert.equal(app.engine.ai.fault, null);
    await until(() => conv('101').status === 'sent' && conv('103').status === 'sent'); await wait(500); assert.deepEqual(mock.sent.map((x) => x.id).sort(), ['101', '103']);
  } finally { await f.close(); }
});
test('gửi lỗi sau khi key hỏng thì không tự gửi lại', async () => {
  const f = await fakeAI(4803), d = { id: 'custom', baseUrl: 'http://localhost:4803/v1', key: 'sk-test-123', model: 'gpt-x' };
  try {
    await post('/api/ai/save', d); app.engine.updateSettings({ defaultMode: 'auto' }); f.state.fail = 401; mock.buyer('101', 'Where is my order?'); await until(() => conv('101').status === 'error');
    mock.fail.send = 'lost'; await app.engine.send('101', 'Hi').catch(() => {}); assert.equal(conv('101').status, 'error'); f.state.fail = 0; await post('/api/ai/save', d); await wait(1500);
    assert.equal(mock.sent.length, 0); assert.equal(conv('101').status, 'error');
  } finally { await f.close(); }
});
test('danh sách hãng: chia nhóm, gợi ý model, xóa trống key thì key cũ mất thật', async () => {
  const a = new AI(fs.mkdtempSync(path.join(dir, 'g'))), pub = a.public(); assert.equal(pub.providers.length, 14); assert.ok(pub.providers.every((p) => pub.groups[p.group] && (p.baseUrl || p.id === 'custom')));
  a.save({ id: 'qwen', baseUrl: 'https://x.test/v1', key: 'sk-1234567890ab', model: 'm' }); assert.equal(a.public().providers.find((p) => p.id === 'qwen').tail, '90ab'); assert.throws(() => a.save({ id: 'xai', model: 'm' }), /Chưa nhập key/);
  a.save({ id: 'custom', baseUrl: 'http://localhost:1/v1', key: 'k-cu', model: 'm' }); assert.equal(a.resolve({ id: 'custom', model: 'm' }).key, 'k-cu'); a.save({ id: 'custom', baseUrl: 'http://localhost:1/v1', key: '', newKey: true, model: 'm' }); assert.equal(a.data.providers.custom.key, '');
  a.forget('qwen'); assert.equal(a.public().active, 'custom'); assert.ok(!JSON.stringify(a.data).includes('90ab'));
  assert.equal(parseReply('<think>{"a":1}</think>{"reply":"Hi","needs_human":false}').reply, 'Hi');
  const real = global.fetch, seen = []; global.fetch = async (u) => { seen.push(u); return new Response(JSON.stringify({ data: ['gemini-2.5-pro', 'models/gemini-9.5-flash', 'gemini-10.0-flash', 'gemini-2.5-flash-image'].map((id) => ({ id })) })); };
  try { const r = await a.models({ id: 'gemini', key: 'AQ.12345678' }); assert.equal(r.suggest, 'gemini-10.0-flash'); assert.equal(r.models.length, 3); global.fetch = async () => new Response('[{"error":{"message":"API key not valid"}}]', { status: 400 }); await assert.rejects(a.models({ id: 'gemini', key: 'AQ.12345678' }), /key không hợp lệ/); } finally { global.fetch = real; }
});

test('shop Chờ duyệt: khách đang chờ sẵn cũng được soạn nháp, không gửi, không soạn lại', async () => {
  app.engine.cfg.maxAutoAgeMs = 86_400_000; await app.engine.catchUp(); await until(() => conv('105').draft); assert.ok(['draft', 'human'].includes(conv('105').status));
  const n = prompts.length; await app.engine.catchUp(); await wait(700); assert.equal(prompts.length, n); assert.equal(mock.sent.length, 0);
  app.engine.dismiss('105'); await app.engine.catchUp(); await wait(700); assert.equal(conv('105').status, 'idle'); assert.equal(prompts.length, n);
});
test('AI đã trả lời, khách nhắn thêm bị tin hệ thống đè lên: vẫn soạn; bản cũ bỏ sót thì mở lại app là thấy', async () => {
  app.engine.updateSettings({ defaultMode: 'auto' }); mock.buyer('102', 'I want a refund'); await until(() => conv('102').status === 'human' && !conv('102').draft && mock.sent.length === 1);
  app.engine.updateSettings({ defaultMode: 'draft' }); mock.buyer('102', 'Any news? It is broken', 'TEXT', { silent: true }); mock.robot('102'); await app.engine.catchUp(); await until(() => conv('102').draft); assert.equal(conv('102').status, 'human');
  const c = conv('102'); c.draft = null; c.status = 'human'; await app.stop(); const f = path.join(dir, 'state.json'), s = JSON.parse(fs.readFileSync(f)); const k = s.convs.find((x) => x.id === '102'); k.draft = null; k.status = 'human'; k.unread = 0; mock.unread = 0; fs.writeFileSync(f, JSON.stringify(s));
  await boot(); await until(() => conv('102').draft); assert.equal(mock.sent.length, 1);
});

test('nhớ ai gửi: AI tự gửi, bạn gửi nháp AI, bạn tự gõ; tin cũ lấy lại từ Nhật ký', async () => {
  mock.buyer('101', 'Where is my order?'); await until(() => conv('101').status === 'draft'); await app.engine.send('101', conv('101').draft.text);
  mock.buyer('103', 'Where is my order?'); await until(() => conv('103').status === 'draft'); await app.engine.send('103', 'Hello, checking now');
  app.engine.updateSettings({ shopModes: { [conv('102').shopId]: 'auto' } }); mock.buyer('102', 'Where is my order?'); await until(() => mock.sent.length === 3 && conv('102').status === 'sent');
  assert.deepEqual(['101', '103', '102'].map((id) => conv(id).sends.map((s) => s.by).join()), ['aiok', 'me', 'ai']); assert.equal(conv('104').sends, undefined);
  await app.stop(); const f = path.join(dir, 'state.json'), s = JSON.parse(fs.readFileSync(f)); for (const c of s.convs) delete c.sends; fs.writeFileSync(f, JSON.stringify(s)); await boot();
  assert.equal(conv('102').sends[0].by, 'ai'); assert.equal(conv('103').sends[0].by, 'me'); assert.equal(conv('103').sends[0].text, 'Hello, checking now');
});

test('lý do cần người: bỏ câu AI lặp lại ý của luật, giữ khi luật chưa nêu', () => {
  assert.deepEqual(tidy(['Hoàn tiền / đổi trả', 'Chưa nhận / mất hàng', 'Khách gửi ảnh, AI không xem được', 'Khách báo chưa nhận hàng và yêu cầu hoàn tiền.', 'Hoàn tiền / đổi trả']), ['Hoàn tiền / đổi trả', 'Chưa nhận / mất hàng', 'Khách gửi ảnh, AI không xem được']);
  assert.deepEqual(tidy(['Khách gửi ảnh, AI không xem được', 'Khách hỏi chất liệu.']), ['Khách gửi ảnh, AI không xem được', 'Khách hỏi chất liệu']);
  assert.deepEqual(tidy(['Hủy đơn', 'Bản nháp có link hoặc email', 'Tin đã quá 7 ngày']), ['Hủy đơn', 'Bản nháp có link hoặc email', 'Tin đã quá 7 ngày']); assert.deepEqual(tidy([]), []);
});

test('khách gửi ảnh: AI xem được, có mô tả, không tự gửi; tin chữ sau đó vẫn chờ duyệt', async () => {
  const url = 'http://127.0.0.1:4802/anh.png'; app.engine.updateSettings({ defaultMode: 'auto' });
  mock.buyer('101', { url }, 'IMAGE'); await until(() => conv('101').draft);
  assert.equal(prompts.at(-1).photos.length, 1); assert.equal(prompts.at(-1).photos[0].type, 'image/png'); assert.deepEqual([...new Set(mock.photoAuth)], [undefined]); // không gửi token cho máy chủ ảnh
  assert.match(conv('101').draft.photoVi, /rách/); assert.ok(conv('101').draft.flags.includes('Khách gửi ảnh')); assert.equal(conv('101').status, 'human');
  mock.buyer('101', 'Where is my order?'); await until(() => prompts.length === 2 && conv('101').draft); await wait(1300); assert.equal(mock.sent.length, 0); assert.equal(conv('101').status, 'human');
  await app.engine.send('101', conv('101').draft.text); mock.buyer('101', 'Where is my order?'); await until(() => mock.sent.length === 2); // trả lời ảnh xong thì tin chữ lại tự gửi
  mock.buyer('103', { url: 'http://127.0.0.1:4801/api/events' }, 'IMAGE'); await until(() => conv('103').draft); // địa chỉ lạ thì không tải
  assert.equal(prompts.at(-1).photos.length, 0); assert.ok(conv('103').draft.flags.includes('Khách gửi ảnh, AI không xem được')); assert.equal(conv('103').draft.photoVi, ''); assert.equal(mock.sent.length, 2);
});
test('ảnh được gửi kèm đúng kiểu; model không đọc được ảnh thì soạn theo chữ', async () => {
  const f = await fakeAI(4803), saved = { id: 'omniroute', baseUrl: 'http://localhost:4803/v1', key: 'sk-test-123', model: 'gpt-x' }, url = 'http://127.0.0.1:4802/anh.png';
  try {
    await post('/api/ai/save', saved); mock.buyer('101', { url }, 'IMAGE'); await until(() => conv('101').draft);
    const c = f.seen.at(-1).messages[1].content; assert.match(c[1].image_url.url, /^data:image\/png;base64,/); assert.match(c[0].text, /CUSTOMER: \[photo 1\]/);
    f.state.noPhoto = true; f.seen.length = 0; mock.buyer('103', { url }, 'IMAGE'); await until(() => conv('103').draft);
    assert.equal(f.seen.length, 2); assert.match(f.seen[1].messages[1].content, /\[photo not shown to you\]/); assert.equal(app.engine.ai.fault, null); assert.ok(conv('103').draft.flags.includes('Khách gửi ảnh, AI không xem được'));
  } finally { await f.close(); }
});
test('soạn lại: gửi kèm các bản cũ để AI viết khác, tối đa 3 bản; khách nhắn tin mới thì bỏ bản cũ', async () => {
  mock.buyer('101', 'Where is my order?'); await until(() => conv('101').status === 'draft');
  assert.deepEqual(prompts[0].tried, []);
  for (let i = 1; i <= 4; i++) { conv('101').draft.text = `draft ${i}`; await app.engine.compose('101', { manual: true }); }
  assert.deepEqual(prompts.slice(1).map((p) => p.tried), [['draft 1'], ['draft 1', 'draft 2'], ['draft 1', 'draft 2', 'draft 3'], ['draft 2', 'draft 3', 'draft 4']]);
  const first = buildPrompt(prompts[0]), redo = buildPrompt({ ...prompts[4], tried: ['We ship in <b>99</b> days'] });
  assert.ok(!first.user.includes('rejected_drafts')); assert.match(redo.user, /<rejected_drafts>\n1\. We ship in ‹b›99‹\/b› days/);
  assert.equal(redo.context, first.context); // số bịa trong bản cũ không được tính là dữ liệu thật
  mock.buyer('101', 'Hello?'); await until(() => prompts.length === 6 && conv('101').status !== 'thinking');
  assert.deepEqual(prompts[5].tried, []); assert.equal(mock.sent.length, 0);
});
test('AI đọc đủ 15 tin thật gần nhất dù bị thông báo hệ thống xen vào, và được chỉ rõ câu cần trả lời', async () => {
  const say = (i, role, type, text, visible = true) => ({ id: String(i), index: String(i), role, type, text, visible, time: i, content: {} });
  const list = []; for (let i = 0; i < 20; i++) list.push(say(i * 2, i % 2 ? 'CUSTOMER_SERVICE' : 'BUYER', 'TEXT', `t${i}.`), say(i * 2 + 1, 'SYSTEM', 'NOTIFICATION', 'he thong'));
  const last = say(99, 'BUYER', 'TEXT', 'Is it <b>lined</b>?'); list.push(last);
  const { user } = buildPrompt({ shopName: 'S', knowledge: '', messages: list, batch: [last], orders: [], products: [], tried: ['old'] });
  const convo = /<conversation>\n([\s\S]*?)\n<\/conversation>/.exec(user)[1].split('\n');
  assert.equal(convo.length, 15); assert.ok(!user.includes('he thong')); assert.ok(convo.at(-1).includes('lined'));
  assert.match(user, /<answer_now>\nCUSTOMER: Is it ‹b›lined‹\/b›\?\n<\/answer_now>/);
  // trang mới nhất toàn thông báo thì tải thêm trang cũ, dừng khi đủ hoặc tới 40 dòng
  const all = Array.from({ length: 60 }, (_, i) => i), client = app.engine.client, post = client.post; let pages = 0;
  client.post = async (_, b) => { pages++; const from = Number(b.page_token || 0); return { messages: all.slice(from, from + b.page_size), next_page_token: String(from + b.page_size) }; };
  try {
    assert.equal((await client.messages('1', '1', 20, (l) => l.length < 25)).length, 30); assert.equal(pages, 3);
    assert.equal((await client.messages('1', '1', 20, () => true)).length, 40); assert.equal((await client.messages('1', '1', 10)).length, 10);
  } finally { client.post = post; }
});
test('khách hỏi tiếp về sản phẩm đã gửi trước đó: AI vẫn có tên và giá', async () => {
  mock.buyer('104', { product_id: '9002' }, 'PRODUCT_CARD'); await until(() => conv('104').draft && conv('104').status !== 'thinking');
  await app.engine.send('104', 'Yes, it is in stock.'); mock.buyer('104', 'And what colors?');
  await until(() => prompts.length === 2 && conv('104').draft);
  assert.equal(prompts[1].batch.length, 1); assert.equal(prompts[1].products[0].title, 'Plaid Double Breasted Blazer');
});
test('đơn đã giao: AI được báo rõ bằng lời, câu nói đơn chưa tới bị viết lại, vẫn sai thì báo người', async () => {
  const now = Date.now() / 1000, done = normOrder({ id: '1', status: 'COMPLETED', collection_time: now - 70 * 86400, delivery_time: now - 62 * 86400 }), moving = normOrder({ id: '2', status: 'IN_TRANSIT', collection_time: now - 86400 });
  const p = (orders) => buildPrompt({ shopName: 'S', knowledge: '', messages: [], batch: [], orders, products: [] }).context;
  assert.match(p([done]), /ALREADY DELIVERED on \d{4}-\d\d-\d\d, 62 day/); assert.ok(!p([moving]).includes('ALREADY DELIVERED')); assert.match(p([moving]), /not delivered yet/);
  for (const s of ["I'm sorry your order hasn’t arrived yet.", 'Sorry for the wait, the team will check.', "So sorry you haven't received it!", 'It is on its way.', 'Lamento que no haya llegado.', 'Tu pedido está en camino.']) {
    assert.equal(checkDelivered(s, [done]).length, 1, s); assert.equal(checkDelivered(s, [done, moving]).length, 0, s); assert.equal(checkDelivered(s, null).length, 0);
  }
  for (const s of ['Tracking shows it was delivered on October 29. Could you check your porch?', 'Sorry about the torn seam, the team will check it.', "If you did not receive it, the team will look into it."]) assert.equal(checkDelivered(s, [done]).length, 0, s);
  const e = app.engine, real = e.ai.draft.bind(e.ai); e.orders = async () => [done]; const fixes = [], day = new Date(done.deliveredAt * 1000).toLocaleDateString('en-US', { timeZone: 'America/Los_Angeles', month: 'long', day: 'numeric' }); let good = true;
  e.ai.draft = async (i) => { const r = await real(i); fixes.push(i.fix); return { ...r, needsHuman: false, reply: i.fix && good ? `Tracking shows it was delivered on ${day}.` : "Sorry it hasn't arrived yet." }; };
  mock.buyer('101', 'where is it'); await until(() => conv('101').draft && conv('101').status !== 'thinking');
  assert.equal(fixes.length, 2); assert.match(fixes[1], /đơn đã giao/); assert.match(conv('101').draft.text, /Tracking shows/); assert.equal(conv('101').status, 'draft');
  good = false; await e.compose('101', { manual: true });
  assert.equal(fixes.length, 4); assert.equal(conv('101').status, 'human'); assert.ok(conv('101').draft.flags.some((f) => /đơn đã giao/.test(f))); assert.equal(mock.sent.length, 0);
});
test('OmniRoute ở máy khác: hiểu địa chỉ gõ gọn, báo rõ khi không nối được, thấy combo kiểu type', async () => {
  const url = (id, baseUrl) => app.engine.ai.resolve({ id, baseUrl, model: 'x' }).baseUrl;
  for (const s of ['192.168.1.20:20128', 'http://192.168.1.20:20128', 'http://192.168.1.20:20128/', '192.168.1.20:20128/v1', 'http://192.168.1.20:20128/dashboard/combos?x=1', 'http://192.168.1.20:20128/v1/models']) assert.equal(url('omniroute', s), 'http://192.168.1.20:20128/v1', s);
  assert.equal(url('omniroute', 'may-kho:20128'), 'http://may-kho:20128/v1'); assert.equal(url('omniroute', 'ai.example.com'), 'https://ai.example.com/v1');
  assert.equal(url('custom', 'https://ai.example.com'), 'https://ai.example.com'); assert.throws(() => url('omniroute', 'http://8.8.8.8:20128'), /https/);
  assert.match((await post('/api/ai/models', { id: 'omniroute', baseUrl: 'localhost:4998' })).error, /máy khác, sửa Địa chỉ API.*192\.168\.1\.20:4998/);
  const s = http.createServer((q, r) => { r.setHeader('Content-Type', 'application/json'); r.end(JSON.stringify({ data: [{ id: 'cskh', type: 'combo' }, { id: 'e', type: 'embedding' }] })); }); await new Promise((r) => s.listen(4803, '127.0.0.1', r));
  try { assert.deepEqual((await post('/api/ai/models', { id: 'omniroute', baseUrl: 'localhost:4803' })).models, [{ id: 'cskh', group: 'Combo của bạn' }]); } finally { s.closeAllConnections(); s.close(); }
});
test('sản phẩm cho AI: chất liệu, size còn hay hết, không lộ số tồn kho, có cả món đã mua', async () => {
  const sku = (color, size, q, price) => ({ sales_attributes: [{ name: 'Color', value_name: color }, { name: 'Size', value_name: size }], inventory: q === null ? undefined : [{ quantity: q }, { quantity: 0 }], price: { sale_price: price } });
  const f = productFacts({ title: 'Knit <b>top', product_status: 'ACTIVATE', skus: [sku('Black', 'S', 20, '30.5'), sku('Black', 'M', 0, '30.5'), sku('Red', 'S', null, '30'), sku('Red', 'M', 17, '35')],
    product_attributes: [{ name: 'Material', values: [{ name: 'Lace' }, { name: 'Knit' }] }, { name: 'Country of origin', values: [{ name: 'X' }] }], description: '<p>Unlined</p>', size_chart: { image: {} } });
  assert.deepEqual(JSON.parse(JSON.stringify(f.options)), [{ option: 'Black', price: '30.5', in_stock: 'S', sold_out: 'M' }, { option: 'Red', price: '30 to 35', in_stock: 'M', stock_unknown: 'S' }]);
  assert.equal(f.details, 'Material: Lace, Knit'); assert.equal(f.description, 'Unlined'); assert.match(f.size_chart, /not included/); assert.equal(f.not_on_sale_now, undefined); const gone = productFacts({ title: 'x', status: 'SELLER_DEACTIVATED', skus: [sku('Black', 'S', 20, '1')] }); assert.equal(gone.not_on_sale_now, true); assert.equal(gone.options[0].sizes, 'S'); assert.equal(gone.options[0].in_stock, undefined);
  assert.ok(!/20|17|origin/i.test(JSON.stringify(f)));
  mock.buyer('101', 'What material is my dress?'); await until(() => conv('101').draft);
  const text = buildPrompt(prompts[0]).context, item = text.slice(text.indexOf('<products>'));
  assert.match(item, /their order/); assert.match(item, /Ribbed Knit Midi Dress/); assert.match(item, /Material: Cotton blend/); assert.match(item, /"in_stock":"S, M","sold_out":"L"/); assert.ok(!/quantity|product_id/.test(item));
  for (const s of ['Only 3 left!', 'We have 20 in stock.', 'Solo quedan 2']) assert.match(checkOutput(s, '').join(), /tồn kho/); assert.deepEqual(checkOutput('Size M is in stock. It comes in 2 colors.', ''), []);
});
test('yêu cầu hoàn và hành trình: vào gói gửi AI bằng lời, đúng đơn, chỉ đọc, không lộ địa chỉ', async () => {
  const at = (id) => fetch(`http://127.0.0.1:4801/api/conversations/${id}/orders`).then((r) => r.json());
  mock.buyer('102', 'where is my refund?'); await until(() => conv('102').draft);
  let ctx = buildPrompt(prompts.at(-1)).context; assert.match(ctx, /NOT refunded yet/); assert.match(ctx, /44\.85 USD/); assert.match(ctx, /Item is too small/); assert.ok(!/last_scans/.test(ctx)); // đã giao: không đưa lần quét cũ cho AI
  mock.buyer('101', 'where is my package'); await until(() => conv('101').draft);
  ctx = buildPrompt(prompts.at(-1)).context; assert.match(ctx, /"last_scans":\[\{"on":"\d{4}-\d\d-\d\d","scan":"Departed the DALLAS/); assert.match(ctx, /"return_request":"none found"/); assert.ok(!/SECRET/.test(ctx));
  const [o] = (await at('101')).orders; assert.equal(o.scans.events.length, 3); assert.deepEqual(o.returns, []); assert.ok(!/SECRET/.test(JSON.stringify(o)));
  assert.equal((await at('102')).orders[0].returns[0].status, 'BUYER_SHIPPED_ITEM');
});
test('trang quản lý đơn hỏng: vẫn soạn được, AI biết là chưa tra được, phần chat không báo hỏng token', async () => {
  mock.fail.manage = 401; mock.buyer('101', 'where is my package'); await until(() => conv('101').draft);
  assert.match(buildPrompt(prompts.at(-1)).context, /"return_request":"unknown \(lookup failed\)"/); assert.equal(app.engine.conn, 'connected'); assert.equal(prompts.at(-1).orders[0].status, 'IN_TRANSIT');
  await app.engine.send('101', 'ok'); assert.equal(mock.sent.length, 1);
});
test('không nói đã hoàn tiền khi TikCRM chưa ghi hoàn xong; xin lỗi vì hoàn tiền lâu không bị nhầm thành đơn trễ', () => {
  const o = (status) => [{ status: 'DELIVERED', deliveredAt: 1, returns: status ? [{ status }] : [] }];
  for (const s of ['Your refund has been processed.', 'We already refunded you.', 'We issued your refund yesterday.', 'Tu reembolso ya fue procesado.']) {
    assert.equal(checkRefunded(s, o('BUYER_SHIPPED_ITEM')).length, 1, s); assert.equal(checkRefunded(s, o()).length, 1, s); assert.equal(checkRefunded(s, o('RETURN_OR_REFUND_REQUEST_COMPLETE')).length, 0, s);
  }
  for (const s of ["Your refund hasn't been issued yet.", 'Your return is being processed.', 'The refund is issued once the return is checked.']) assert.equal(checkRefunded(s, o('BUYER_SHIPPED_ITEM')).length, 0, s);
  assert.equal(checkDelivered('Sorry the refund is taking a while.', o()).length, 0); assert.equal(checkDelivered("Sorry it hasn't arrived yet.", o()).length, 1);
});
test('nhận ra bot đã trả lời: lời chào, tin mẫu, tin trễ, hẹn chuyển người thì không tính', () => {
  let n = 0; const m = (role, text, time, type = 'TEXT') => ({ id: String(++n), index: '', role, type, text, time, visible: true, content: {} });
  const ask = () => m('BUYER', 'Where is my package?', 100), say = (...l) => botState([m('CUSTOMER_SERVICE', 'Hi', 10), ask(), ...l]);
  assert.equal(say(), 'wait'); assert.equal(say(m('ROBOT', 'Your package is in Dallas.', 107)), 'done');
  assert.equal(say(m('ROBOT', 'Thank you for getting in touch. How may I help you today? Is it available?', 107)), '');
  assert.equal(say(m('ROBOT', "We've shipped your order out! You can now track it.", 107)), '');
  assert.equal(say(m('ROBOT', 'Your package is in Dallas.', 900)), 'wait'); // quá trễ so với câu hỏi: là tin tự gửi
  assert.equal(say(m('ROBOT', 'I will transfer you to an agent.', 107)), '');
  assert.equal(say(m('ROBOT', 'Your package is in Dallas.', 107), m('SYSTEM', 'The chat has been assigned to Customer Service#1', 120, 'ALLOCATED_SERVICE')), 'done'); // trả lời xong mới giao nhân viên
  assert.equal(say(m('SYSTEM', 'The chat has been assigned to Customer Service#1', 101, 'ALLOCATED_SERVICE')), '');
  assert.equal(botState([ask(), m('ROBOT', 'It is in Dallas.', 105), m('BUYER', 'And when does it arrive?', 200)]), 'wait');
  assert.equal(botState([m('BUYER', '[Hình ảnh]', 100, 'IMAGE'), m('ROBOT', 'I see it.', 105)]), 'done'); assert.equal(botState([m('BUYER', '[Hình ảnh]', 100, 'IMAGE')]), ''); assert.equal(botState([m('CUSTOMER_SERVICE', 'Hi', 1)]), '');
  assert.equal(unansweredBatch([ask(), m('CUSTOMER_SERVICE', 'Good news! Your order for the dress is in transit', 300)]).length, 1);
});
test('bot TikCRM đã trả lời thì app không soạn, không gửi; chào hỏi hoặc tắt nhường thì vẫn soạn; việc của quản lý thành ca', async () => {
  app.engine.updateSettings({ defaultMode: 'auto' }); const e = app.engine;
  mock.buyer('101', 'where is it'); mock.robot('101', 'Your package was last scanned in Dallas.');
  await until(() => conv('101').bot); assert.equal(conv('101').status, 'sent'); assert.equal(prompts.length, 0); assert.equal(mock.sent.length, 0);
  await e.compose('101', { manual: true }); assert.equal(prompts.length, 1); assert.ok(conv('101').draft); // bạn bấm thì vẫn soạn được
  e.updateSettings({ defaultMode: 'draft' });
  mock.buyer('102', 'My blazer is damaged'); mock.robot('102', 'Sorry to hear that. Try a warm iron.'); await until(() => conv('102').bot); assert.equal(conv('102').status, 'sent'); assert.equal(conv('102').draft, null); assert.equal(conv('102').case.reason, 'Hàng lỗi, sai hàng');
  mock.buyer('103', 'where is it'); mock.robot('103', 'Hi! How can we help you?'); await until(() => conv('103').draft);
  e.updateSettings({ yieldBot: false }); mock.buyer('104', 'where is it'); mock.robot('104', 'It is in Dallas.'); await until(() => conv('104').draft); assert.ok(!conv('104').bot);
});
test('đợi bot một lát rồi mới soạn; bot trả lời chậm thì bỏ nháp chưa gửi; đã giao nhân viên thì không đợi', async () => {
  app.engine.cfg.botWaitMs = 3500; const t = Date.now(); mock.buyer('103', 'where is it'); mock.handOver('103'); mock.buyer('101', 'where is it');
  await until(() => conv('103').draft); await until(() => conv('101').status === 'waiting', 500); assert.ok(!conv('101').draft); assert.ok(Date.now() - t < 3000);
  await until(() => conv('101').draft); assert.ok(Date.now() - t >= 2400);
  mock.robot('101', 'Your package was last scanned in Dallas.', { live: true }); await until(() => conv('101').bot); assert.equal(conv('101').status, 'sent'); assert.equal(conv('101').draft, null);
  mock.buyer('101', 'thanks, one more thing'); await until(() => conv('101').status === 'waiting'); await until(() => conv('101').draft);
});
test('hạn shop trả lời yêu cầu hoàn: chỉ đưa khi đang chờ xử lý và còn hạn', () => {
  const o = (status, respondBy) => buildPrompt({ shopName: 's', knowledge: '', messages: [], batch: [], products: [], orders: [{ id: '1', status: 'DELIVERED', deliveredAt: 1, items: [], returns: [{ status, type: 'REFUND', createdAt: 1, updatedAt: 1, respondBy }] }] }).context, soon = Date.now() / 1000 + 86400;
  assert.match(o('RETURN_OR_REFUND_REQUEST_PENDING', soon), /"shop_answers_by":"\d{4}/); assert.ok(!/shop_answers_by/.test(o('RETURN_OR_REFUND_REQUEST_PENDING', 5) + o('BUYER_SHIPPED_ITEM', soon) + o('RETURN_OR_REFUND_REQUEST_PENDING', 0)));
});
test('bảng size: đưa về một dạng, bắt số đọc nhầm, nhận ra số đo của sản phẩm', () => {
  const c = normChart(DEMO_CHART); assert.equal(chartProblem(c), ''); assert.deepEqual(c.columns, ['US', 'Bust', 'Waist']);
  const f = chartFacts(c); assert.match(f.measured_on, /NOT the body/); assert.equal(f.sizes[1], 'M: US 6, Bust 38.6, Waist 29.9'); assert.equal(f.unit, 'inch');
  const wrong = normChart({ ...DEMO_CHART, rows: DEMO_CHART.rows.map((r) => (r.size === 'M' ? { ...r, values: ['6', '33.6', '29.9'] } : r)) });
  assert.match(chartProblem(wrong), /Bust không tăng đều/); assert.ok(!sameChart(c, wrong)); assert.ok(sameChart(c, normChart(JSON.parse(JSON.stringify(DEMO_CHART)))));
  assert.match(chartProblem(normChart({ ...DEMO_CHART, unit: '' })), /đơn vị/); assert.equal(normChart({ columns: ['Bust'], rows: [] }), null); assert.equal(normChart({ found: false }), null);
  assert.equal(normChart({ ...DEMO_CHART, measured_on: 'unknown', columns: ['US', 'Bust', 'Length'] }).on, 'garment'); assert.equal(normChart({ ...DEMO_CHART, measured_on: 'unknown' }).on, 'unknown');
  const say = (text) => asksSize([{ role: 'BUYER', type: 'TEXT', text }]);
  for (const s of ['What size should I get?', "I'm 5'4 and 140 lbs", 'I wear a 34DD', 'should I get M or L', '¿Qué talla me queda?', 'bust 38 waist 30']) assert.ok(say(s), s); for (const s of ['where is my order', 'I want a refund', 'what material is it']) assert.ok(!say(s), s);
});
test('khách hỏi size: AI đọc ảnh một lần, dùng số đo để tư vấn; không hỏi size thì không đọc; mở lại app vẫn nhớ', async () => {
  const e = app.engine, real = e.ai.readSizes.bind(e.ai); let n = 0; e.ai.readSizes = async (p) => { n++; assert.equal(p.type, 'image/png'); return real(p); };
  mock.buyer('101', 'where is my order'); await until(() => conv('101').draft); assert.equal(n, 0); assert.match(buildPrompt(prompts.at(-1)).context, /not included here/);
  mock.buyer('101', 'I ordered the ribbed dress. My bust is 36, what size?'); await until(() => conv('101').draft && prompts.length === 2); assert.equal(n, 2); // hai lần đọc độc lập
  assert.match(buildPrompt(prompts.at(-1)).context, /M: US 6, Bust 38\.6, Waist 29\.9/);
  mock.buyer('101', 'and the waist?'); await until(() => prompts.length === 3); assert.equal(n, 2);
  e.store.flush(); assert.equal(new Store(dir).sizes['anh-9001'].rows.length, 3);
});
test('hai lần đọc khác nhau: không đưa số đo cho AI, báo bạn xem; bạn sửa và lưu thì dùng', async () => {
  const e = app.engine; let n = 0; e.ai.readSizes = async () => ({ ...DEMO_CHART, rows: DEMO_CHART.rows.map((r, i) => (i === 2 && n++ ? { ...r, values: ['8/10', '46.9', '32.3'] } : r)) });
  mock.buyer('101', 'what size is my dress for a 36 bust?'); await until(() => conv('101').draft);
  assert.equal(conv('101').status, 'human'); assert.ok(conv('101').draft.flags.some((f) => /Bảng size/.test(f))); assert.ok(!/38\.6/.test(buildPrompt(prompts.at(-1)).context));
  const at = { shopId: '7001', productId: '9001' }, r = await post('/api/size-chart', at); assert.match(r.chart.check, /khác nhau/);
  assert.match((await post('/api/size-chart', { ...at, chart: { ...r.chart, unit: '' } })).error, /inch hoặc cm/);
  const ok = await post('/api/size-chart', { ...at, chart: { ...r.chart, rows: normChart(DEMO_CHART).rows } }); assert.equal(ok.chart.check, ''); assert.equal(ok.chart.by, 'me');
  await e.compose('101', { manual: true }); assert.match(buildPrompt(prompts.at(-1)).context, /Bust 40\.9/); assert.ok(!conv('101').draft.flags.some((f) => /Bảng size/.test(f)));
});
test('model không đọc được ảnh bảng size: vẫn soạn, không thử lại liên tục, không báo hỏng AI; số lẻ bịa thì bị chặn', async () => {
  const e = app.engine; let n = 0; e.ai.readSizes = async () => { n++; throw new Error('no vision'); };
  mock.buyer('101', 'what size is the ribbed dress?'); await until(() => conv('101').draft); assert.match(buildPrompt(prompts.at(-1)).context, /not included here/); assert.equal(e.ai.fault, null);
  const was = n; await e.compose('101', { manual: true }); assert.equal(n, was);
  assert.match(checkOutput('The bust is 39.4 in', 'M: Bust 38.6').join(), /số đo/); assert.deepEqual(checkOutput('The bust is 38.6 in', 'M: Bust 38.6'), []);
});
test('ngày giao dự kiến: chỉ đơn chưa giao, quá ngày thì báo chậm; ngày bịa bị chặn', () => {
  const now = Date.now() / 1000, o = (x) => normOrder({ id: '1', status: 'IN_TRANSIT', create_time: now - 9e5, collection_time: now - 5e5, delivery_sla_time: now + 3 * 86400, ...x });
  const ctx = (x) => buildPrompt({ shopName: 's', knowledge: '', messages: [], batch: [], products: [], orders: [o(x)] }).context;
  assert.match(ctx({}), /"expected_by":"\d{4}-\d\d-\d\d"/); assert.match(ctx({ delivery_sla_time: now - 3 * 86400 }), /expected_date_has_passed/); assert.ok(!/"expected_by"/.test(ctx({ delivery_sla_time: now - 3 * 86400 })));
  assert.ok(!/expected_/.test(ctx({ status: 'DELIVERED', delivery_time: now - 86400 }) + ctx({ cancel_time: now }) + ctx({ delivery_sla_time: 0 })));
  const bad = (s) => checkOutput(s, '"expected_by":"2026-03-09" CUSTOMER: my party is on April 2').some((f) => /ngày/.test(f));
  for (const s of ["It's expected by March 9.", 'Expected by Mar 9', 'Se espera para el 9 de marzo.', 'I hope it makes it by April 2', 'You may 100% check the size', 'Size 8/10 is in stock']) assert.ok(!bad(s), s);
  for (const s of ["It's expected by March 12.", 'Llega aproximadamente el 12 de marzo.']) assert.ok(bad(s), s);
});
test('người nhận: vào gói gửi AI và bảng đơn, bỏ phần bị che, câu có số điện thoại thì chờ duyệt', async () => {
  mock.buyer('101', 'What address is it going to?'); await until(() => conv('101').draft);
  const ctx = buildPrompt(prompts.at(-1)).context; assert.match(ctx, /"ship_to":\{"name":"Demo Buyer"/); assert.match(ctx, /12 Demo St/); assert.match(ctx, /555-0147/);
  assert.equal(normOrder({ id: '1', recipient_address: { name: 'D***o', phone_number: '(+1)202*****47', full_address: 'US, T***' } }).shipTo, null); assert.equal(normOrder({ id: '1' }).shipTo, null);
  for (const s of ['Your number is (+1)202-555-0147', 'It is 202 555 0147']) assert.ok(checkOutput(s, ctx).includes('Bản nháp có số điện thoại'), s);
  for (const s of ['The number ends in 0147.', 'It goes to 12 Demo St, Dallas.']) assert.deepEqual(checkOutput(s, ctx), [], s);
  app.engine.store.flush(); assert.ok(!/Demo St|555-0147/.test(fs.readFileSync(path.join(dir, 'state.json'), 'utf8')));
});
test('size: tìm đúng món khách đang hỏi, không chắc thì không chọn', () => {
  const it = (product_id, title, ...v) => ({ product_id, title, variants: v.map((name) => ({ name })) }), A = it('a', 'Ribbed Knit Midi Dress for Women', 'Black, S', 'Red, M'), B = it('b', 'Plaid Double Breasted Blazer', 'Black, S'), T = 1e9;
  const say = (text, d = 0) => ({ type: 'TEXT', role: 'BUYER', text, time: T - d * 86400, content: {} }), card = (id, d = 0, role = 'BUYER') => ({ type: 'PRODUCT_CARD', role, text: '', time: T - d * 86400, content: { product_id: id } }), oc = (id) => ({ type: 'ORDER_CARD', role: 'BUYER', text: '', time: T, content: { order_id: id } });
  const order = (id, ...p) => ({ id, items: p.map((productId) => ({ productId })) }), f = (recent, items, orders = [], n = 1) => askedProduct({ ask: recent.slice(-n), recent, items, orders });
  assert.equal(f([card('b'), card('a'), say('what size?')], [A, B]), 'a'); assert.equal(f([card('a', 1), say('ok', 1), say('bust 36?')], [A, B]), 'a'); // thẻ mới nhất
  assert.equal(f([card('b'), card('a'), say('what size?')], [A, B], [], 3), ''); assert.equal(f([card('b'), card('a'), say('what size in the blazer?')], [A, B], [], 3), 'b'); // hai thẻ một lúc
  assert.equal(f([card('a'), say('what size in the plaid blazer?')], [A, B]), 'b'); assert.equal(f([say('the dress'), say('bust 36')], [A, B]), 'a'); // gọi tên
  assert.equal(f([card('a', 9), say('what size?')], [A, B]), ''); // thẻ quá cũ
  assert.equal(f([say('what size should I get?')], [A], [order('1', 'a')]), ''); assert.equal(f([say('I ordered M, is it too small?')], [A], [order('1', 'a')]), 'a'); assert.equal(f([say('I ordered M, is it too small?')], [A, B], [order('1', 'a', 'b')]), '');
  assert.equal(f([oc('1'), say('what size?')], [A, B], [order('1', 'b')]), 'b'); assert.equal(f([oc('1'), say('what size?')], [A, B], [order('1', 'a', 'b')]), ''); assert.equal(f([card('z'), say('what size?')], [A], [order('1', 'a')]), ''); // thẻ của món không tải được
  assert.equal(f([say('what size in the green dress?')], [A], [order('1', 'a')]), ''); assert.equal(f([say('what size in the red dress?')], [A], [order('1', 'a')]), 'a'); assert.equal(f([say('dress or blazer, what size?')], [A, B]), ''); assert.equal(f([], []), '');
});
test('ảnh bảng size không khớp size đang bán thì không dùng', () => {
  const c = normChart(DEMO_CHART), p = (...s) => ({ skus: s.map((x) => ({ sku_name: `Black, ${x}` })) });
  assert.ok(chartFits(c, p('S', 'M', 'L', 'XL'))); assert.ok(chartFits(c, p('Small', 'Medium'))); assert.ok(chartFits(c, p('4', '6', '8'))); assert.ok(chartFits(c, p('One size'))); assert.ok(!chartFits(c, p('26', '28', '30'))); assert.ok(!chartFits(c, p('L', '2XL', '3XL', '4XL')));
  assert.ok(chartFits(normChart({ ...DEMO_CHART, rows: [{ size: 'XXL', values: ['14', '44', '36'] }] }), p('2XL')));
});
test('chưa rõ món thì không đọc ảnh, không có số đo; khách nói rõ thì đúng bảng của món đó', async () => {
  const e = app.engine, real = e.client.product.bind(e.client), read = e.readChart.bind(e); const got = []; e.readChart = (p, o) => { got.push(p.size_chart.image.uri); return read(p, o); }; assert.ok(real);
  mock.buyer('101', 'what size should I get, bust 36?'); await until(() => conv('101').draft && conv('101').status !== 'thinking');
  let ctx = buildPrompt(prompts.at(-1)).context; assert.equal(got.length, 0); assert.match(ctx, /"customer_is_asking_about_this":"unclear"/); assert.ok(!/38\.6/.test(ctx)); assert.equal(conv('101').draft.size.id, '');
  mock.buyer('101', { product_id: '9002' }, 'PRODUCT_CARD'); mock.buyer('101', 'this one'); await until(() => conv('101').draft?.size?.id === '9002' && conv('101').status !== 'thinking');
  const user = buildPrompt(prompts.at(-1)).user; assert.deepEqual([...new Set(got)], ['anh-9002']); assert.match(user, /\[product card: Plaid Double Breasted Blazer\]/); assert.equal((user.match(/Bust 38\.6/g) || []).length, 1); assert.equal(conv('101').draft.size.used, true);
});
// ---- kế hoạch chăm sóc khách ----
const care = (id, body) => fetch(`http://localhost:4801/api/conversations/${id}/care`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).then((r) => r.status);
const NOW = () => Math.floor(Date.now() / 1000);
test('hạn 24 giờ: tính từ tin đầu tiên chưa được trả lời, tin mẫu không dừng đồng hồ', () => {
  let n = 0; const m = (role, text, time, type = 'TEXT') => ({ id: String(++n), role, text, time, type, visible: true, content: {} });
  assert.equal(waitingSince([m('BUYER', 'a', 10), m('CUSTOMER_SERVICE', 'ok', 20), m('BUYER', 'b', 30), m('BUYER', 'c', 40)]), 30);
  assert.equal(waitingSince([m('BUYER', 'a', 10), m('ROBOT', "We've shipped your order out!", 12), m('BUYER', 'b', 30)]), 10);
  assert.equal(waitingSince([m('BUYER', 'a', 10), m('ROBOT', 'Yes, we ship to Texas.', 15), m('BUYER', 'b', 300)]), 300);
  assert.equal(waitingSince([m('BUYER', 'a', 10), m('CUSTOMER_SERVICE', 'Good news! Your order for X is on the way', 20)]), 10);
  assert.equal(waitingSince([m('BUYER', 'a', 10), m('SYSTEM', 'assigned', 20, 'ALLOCATED_SERVICE')]), 10); assert.equal(waitingSince([m('BUYER', 'a', 10), m('CUSTOMER_SERVICE', 'ok', 20)]), 0);
});
test('sự cố và bước: theo đơn hàng, không coi câu hỏi chính sách hay đơn còn hạn là sự cố', () => {
  const T = NOW(), b = (text) => [{ type: 'TEXT', role: 'BUYER', text, content: {}, time: T }], o = (x) => ({ id: '1', time: T - 5 * 86400, items: [{ productId: 'a', name: 'A' }], status: 'IN_TRANSIT', shippedAt: T - 86400, deliveredAt: 0, cancelledAt: 0, deliverBy: T + 86400, ...x });
  const done = o({ status: 'DELIVERED', deliveredAt: T - 3600 }), wait = o({ status: 'AWAITING_SHIPMENT', shippedAt: 0 });
  assert.equal(problemOf(b('what is your return policy?'), []), ''); assert.equal(problemOf(b('I want a refund'), [done]), 'Hoàn tiền, đổi trả'); assert.equal(problemOf(b('I want a refund'), null), 'Hoàn tiền, đổi trả');
  assert.equal(problemOf(b('I have not received it'), [o()]), ''); assert.equal(problemOf(b('I have not received it'), [o({ deliverBy: T - 9 })]), 'Chưa nhận được hàng'); assert.equal(problemOf(b('I never got it'), [done]), 'Chưa nhận được hàng');
  assert.equal(problemOf(b('It is damaged, I want a refund'), [done]), 'Hàng lỗi, sai hàng'); assert.equal(problemOf(b('It gave me a rash'), []), 'Liên quan sức khỏe'); assert.equal(problemOf(b('hello'), [done]), '');
  const s = (orders, kase, batch) => stepOf({ orders, kase, batch });
  assert.equal(s([]), '1'); assert.equal(s([wait]), '2'); assert.equal(s([o()]), '3'); assert.equal(s([done]), '4'); assert.equal(s(null), ''); assert.equal(s([o({ status: 'COMPLETED', deliveredAt: T - 90 * 86400 })]), '4');
  assert.equal(s([o()], { reason: 'Khác', closedAt: 0 }), '5'); assert.equal(s([wait], { reason: 'Hủy đơn', closedAt: 0 }), '2'); assert.equal(s([done], { reason: 'Khác', closedAt: T - 9 }), '6'); assert.equal(s([done], { reason: 'Khác', closedAt: T - 20 * 86400 }), '4');
  assert.equal(s([o()], null, [{ type: 'PRODUCT_CARD', content: { product_id: 'z' } }]), '1'); assert.equal(s([o()], null, [{ type: 'PRODUCT_CARD', content: { product_id: 'a' } }]), '3');
});
test('công tắc từng bước: mặc định chờ duyệt, chỉ bước đã bật mới tự gửi', async () => {
  assert.deepEqual(new Store(fs.mkdtempSync(path.join(dir, 's'))).settings.stepModes, {});
  app.engine.updateSettings({ defaultMode: 'auto', stepModes: { ...Object.fromEntries('12456'.split('').map((k) => [k, 'draft'])), 3: 'auto', 9: 'auto' } }); assert.equal(app.engine.store.settings.stepModes[9], undefined);
  mock.buyer('103', 'Where is my order?'); mock.buyer('101', 'Where is my order?'); // 103 vừa đặt, 101 đang giao
  await until(() => conv('103').status === 'draft' && conv('101').status === 'sent'); await wait(500); assert.deepEqual(mock.sent.map((s) => s.id), ['101']); assert.equal(conv('103').step, '2'); assert.equal(conv('101').step, '3');
  mock.buyer('102', 'I want a refund'); await until(() => conv('102').status === 'human' && conv('102').draft); assert.equal(conv('102').step, '5'); assert.equal(mock.sent.length, 1);
});
test('không tra được đơn thì chưa rõ bước, không tự gửi', async () => {
  app.engine.updateSettings({ defaultMode: 'auto' }); app.engine.orders = async () => null;
  mock.buyer('101', 'Where is my order?'); await until(() => conv('101').draft && conv('101').status !== 'thinking'); await wait(400); assert.equal(conv('101').step, ''); assert.equal(mock.sent.length, 0);
});
test('ca sự cố: tự mở, trả lời rồi vẫn mở, đóng xong không tự mở lại', async () => {
  mock.buyer('102', 'The blazer came broken, I want a refund'); await until(() => conv('102').draft && conv('102').status === 'human'); const c = conv('102');
  assert.equal(c.case.reason, 'Hàng lỗi, sai hàng'); assert.ok(c.case.want); assert.equal(c.case.order.status, 'DELIVERED'); assert.ok(c.since);
  await app.engine.send('102', 'Sorry about that'); assert.equal(c.status, 'sent'); assert.equal(c.since, 0); assert.equal(c.case.closedAt, 0);
  assert.equal(await care('102', { action: 'open' }), 409); assert.equal(await care('102', { action: 'save', reason: 'xyz' }), 400); assert.equal(await care('102', { action: 'save', reason: 'Khác', note: 'đã duyệt' }), 200); assert.equal(c.case.notes[0].text, 'đã duyệt'); assert.equal(c.case.reason, 'Khác');
  assert.equal(await care('102', { action: 'close' }), 200); assert.equal(c.step, '6'); await app.engine.ordersOf('102'); assert.ok(c.case.closedAt); assert.equal(await care('102', { action: 'save' }), 409);
  await wait(1100); mock.buyer('102', 'It is broken again, refund'); await until(() => !c.case.closedAt && c.step === '5'); assert.equal(c.past.length, 1); assert.equal(await care('zz', { action: 'open' }), 404);
});
test('tự xử lý: AI không soạn không gửi cho khách đó, giao lại thì soạn', async () => {
  app.engine.updateSettings({ defaultMode: 'auto' }); assert.equal(await care('101', { action: 'mine' }), 200);
  mock.buyer('101', 'Where is my order?'); await wait(1500); assert.equal(prompts.length, 0); assert.equal(mock.sent.length, 0); assert.equal(conv('101').status, 'waiting');
  await app.engine.catchUp(); await wait(300); assert.equal(prompts.length, 0); assert.equal(await care('101', { action: 'ai' }), 200); await until(() => mock.sent.length === 1);
});
test('tự xử lý bấm giữa lúc AI đang soạn thì tin không được tự gửi', async () => {
  app.engine.updateSettings({ defaultMode: 'auto' }); mock.buyer('101', 'Where is my order?'); await until(() => conv('101').status === 'thinking'); await care('101', { action: 'mine' });
  await until(() => conv('101').status === 'draft'); await wait(300); assert.equal(mock.sent.length, 0);
});
test('nhắc hạn: mỗi mốc một lần, đọc lại chat trước khi báo', async () => {
  const e = app.engine; e.cfg.maxAutoAgeMs = 7 * 86_400_000; e.updateSettings({ defaultMode: 'off' }); const due = () => e.store.log.filter((l) => l.kind === 'due'), c = conv('105'), set = (h) => { mock.convs.get('105').messages.at(-1).create_time = NOW() - h * 3600; c.since = NOW() - h * 3600; };
  await e.remind(); assert.equal(due().length, 0); set(19); await e.remind(); await e.remind(); assert.equal(due().length, 1); assert.match(due()[0].text, /còn [45] giờ/);
  set(25); await e.remind(); await e.remind(); assert.equal(due().length, 2); assert.match(due()[0].text, /quá 24 giờ/);
  mock.convs.get('105').messages.push({ ...mock.convs.get('105').messages[0], id: '99999', index: '99999', create_time: NOW() }); set(26); mock.convs.get('105').messages.at(-1).create_time = NOW(); c.warned = ''; await e.remind(); assert.equal(due().length, 2); assert.equal(c.since, 0); assert.equal(c.status, 'sent');
});
test('dữ liệu bản cũ: có giờ chờ sau khi mở lại app', async () => {
  delete conv('105').since; app.engine.store.flush(); await app.stop(); await boot(); assert.equal(conv('105').since, conv('105').latest.time);
});
test('AI xác định bước, app kiểm lại bằng đơn thật', () => {
  const T = NOW(), o = (id, x) => ({ id, time: T - 5 * 86400, items: [{ productId: 'a', name: 'A' }], status: 'IN_TRANSIT', shippedAt: T - 86400, deliveredAt: 0, cancelledAt: 0, deliverBy: T + 86400, ...x });
  const way = o('1'), done = o('2', { status: 'DELIVERED', deliveredAt: T - 3600, time: T - 9 * 86400 }), fresh = o('3', { status: 'AWAITING_SHIPMENT', shippedAt: 0 }), gone = o('4', { status: 'CANCELLED', cancelledAt: T - 9 });
  const j = (step, orders, x = {}, text = 'hello') => { const r = judge({ ai: { step, orderId: '', problem: 'none', ...x }, orders, batch: [{ type: 'TEXT', role: 'BUYER', text, content: {}, time: T }] }); return [r.step, r.reason, !!r.doubt]; };
  assert.deepEqual(j('3', [way, done], { orderId: '1' }), ['3', '', false]); assert.deepEqual(j('4', [way, done], { orderId: '2' }), ['4', '', false]); // đơn cũ, không phải đơn mới nhất
  assert.deepEqual(j('3', [way, done]), ['3', '', true]); assert.deepEqual(j('3', [way]), ['3', '', false]); assert.deepEqual(j('1', [done]), ['1', '', false]);
  assert.deepEqual(j('3', [done]), ['4', '', true]); assert.deepEqual(j('4', [way]), ['4', '', true]); assert.deepEqual(j('3', null), ['3', '', true]); assert.deepEqual(j('3', []), ['3', '', true]); assert.deepEqual(j('3', [gone], { orderId: '4' }), ['3', '', true]);
  assert.deepEqual(j('5', [done], { problem: 'size' }), ['5', 'Sai size', false]); assert.deepEqual(j('5', [done], { problem: 'xyz' }), ['5', 'Khác', false]); assert.deepEqual(j('2', [fresh], { problem: 'cancel' }), ['2', 'Hủy đơn', false]); assert.deepEqual(j('4', [done], { problem: 'size' }), ['4', '', true]);
  assert.deepEqual(j('5', [way], { problem: 'not_received' }), ['3', '', false]); assert.deepEqual(j('5', [done], { problem: 'not_received' }), ['5', 'Chưa nhận được hàng', false]);
  assert.deepEqual(j('4', [done], {}, 'no refund needed, all good'), ['4', '', true]); assert.deepEqual(j('4', [done], {}, 'it gave me a rash'), ['5', 'Liên quan sức khỏe', false]); // từ khóa nặng thì luôn mở ca
  assert.deepEqual(j('', [done]), ['4', '', false]); assert.equal(parseReply('{"reply":"x","stage":4,"order_id":2,"problem":"size"}').read.step, '4'); assert.equal(parseReply('{"reply":"x","stage":"9"}').read.step, ''); assert.equal(parseReply('{"reply":"x"}').read.step, '');
});
test('AI nhận ra sự cố không có từ khóa, giữ nguyên khi mở lại chat, đóng ca thì sang bước 6', async () => {
  says = { stage: '5', order_id: '', problem: 'size', stage_vi: 'mặc không vừa' }; mock.buyer('102', 'I can barely breathe in it'); await until(() => conv('102').draft && conv('102').status !== 'thinking'); const c = conv('102');
  assert.equal(c.case.reason, 'Sai size'); assert.equal(c.case.by, 'ai'); assert.equal(c.step, '5'); assert.equal(c.stepWhy, 'mặc không vừa'); assert.match(buildPrompt(prompts.at(-1)).user, /<orders>/); assert.ok(!/<case>/.test(buildPrompt(prompts.at(-1)).user));
  await app.engine.ordersOf('102'); assert.equal(c.step, '5'); assert.equal(c.stepBy, 'ai'); await app.engine.send('102', 'Sorry'); await care('102', { action: 'close' }); assert.equal(c.step, '6'); await app.engine.ordersOf('102'); assert.equal(c.step, '6'); assert.ok(c.case.closedAt);
  await wait(1100); says = { stage: '6', problem: 'none' }; mock.buyer('102', 'thank you so much'); await until(() => c.draft && c.status !== 'thinking'); assert.ok(c.case.closedAt); assert.equal(c.step, '6'); assert.match(buildPrompt(prompts.at(-1)).user, /<case>\nProblem settled by the shop on [\d-]+: wrong size/);
});
test('AI và đơn không khớp thì không tự gửi, khớp thì gửi', async () => {
  app.engine.updateSettings({ defaultMode: 'auto' }); says = { stage: '4', problem: 'none' };
  mock.buyer('101', 'love it'); await until(() => conv('101').draft && conv('101').status !== 'thinking'); await wait(300); assert.ok(conv('101').doubt); assert.equal(mock.sent.length, 0); // đơn 101 còn đang giao
  says = { stage: '3', problem: 'none' }; mock.buyer('101', 'where is it now?'); await until(() => mock.sent.length === 1); assert.equal(conv('101').doubt, ''); assert.equal(conv('101').step, '3');
});
test('AI không coi là sự cố thì không mở ca theo từ khóa; AI hỏng thì vẫn mở', async () => {
  says = { stage: '4', problem: 'none' }; mock.buyer('102', 'No refund needed, it fits now'); await until(() => conv('102').draft && conv('102').status !== 'thinking'); await app.engine.ordersOf('102'); assert.equal(conv('102').case, undefined); assert.equal(conv('102').step, '4');
  app.engine.ai.draft = async () => { throw new Error('hỏng'); }; mock.buyer('102', 'I want a refund now'); await until(() => conv('102').status === 'error' && conv('102').case); assert.equal(conv('102').case.by, 'app'); assert.equal(conv('102').step, '5');
});
test('bộ tình huống: đủ 102 mục, lý do ca hợp lệ, có trong lời dặn AI', async () => {
  const codes = Object.keys(SITUATIONS); assert.equal(codes.length, 102); assert.equal(new Set(codes).size, 102);
  for (const [k, v] of Object.entries(SITUATIONS)) { assert.match(k, /^[1-6C]\.\d+$/); assert.ok(v.name); assert.ok(!v.reason || REASONS.includes(v.reason), k); assert.ok(PLAYBOOK.includes(`\n${k} `), k); }
  assert.deepEqual(app.engine.store.settings.stepModes, ALL); assert.equal(parseReply('{"reply":"x","situation":"c.13","needs_human":false}').read.sit, 'C.13'); assert.ok(app.engine.snapshot().situations['5.4'].manager);
});
test('tình huống của AI: mở đúng loại ca, việc nhẹ không sang bước 5', () => {
  const T = NOW(), o = (x) => ({ id: '1', time: T - 86400, items: [{ productId: 'a', name: 'A' }], status: 'AWAITING_SHIPMENT', shippedAt: 0, deliveredAt: 0, cancelledAt: 0, deliverBy: T + 86400, ...x });
  const way = o({ status: 'IN_TRANSIT', shippedAt: T - 9 }), done = o({ status: 'DELIVERED', shippedAt: T - 9, deliveredAt: T - 5 });
  const j = (step, sit, orders, x = {}) => { const r = judge({ ai: { step, sit, orderId: '', problem: 'none', human: false, ...x }, orders, batch: [{ type: 'TEXT', role: 'BUYER', text: 'hello', content: {}, time: T }] }); return [r.step, r.reason, r.sit, !!r.doubt]; };
  assert.deepEqual(j('1', '1.4', []), ['1', 'Cần bổ sung thông tin', '1.4', false]); assert.deepEqual(j('1', '1.5', []), ['1', '', '1.5', false]); assert.deepEqual(j('1', '1.5', [], { human: true }), ['1', 'Cần bổ sung thông tin', '1.5', false]);
  assert.deepEqual(j('2', '2.7', [o()]), ['2', 'Việc về đơn hàng', '2.7', false]); assert.deepEqual(j('2', '2.4', [o()], { problem: 'cancel' }), ['2', 'Hủy đơn', '2.4', false]); assert.deepEqual(j('3', '2.3', [way], { problem: 'address' }), ['3', 'Đổi địa chỉ', '2.3', false]);
  assert.deepEqual(j('5', '5.4', [done]), ['5', 'Hàng lỗi, sai hàng', '5.4', false]); assert.deepEqual(j('5', '', [done]), ['5', 'Khác', '', false]); assert.deepEqual(j('4', '9.9', [done]), ['4', '', '', false]);
  assert.deepEqual(j('5', '5.1', [way], { problem: 'not_received' }), ['3', '', '', false]); assert.deepEqual(j('4', 'C.13', [done]), ['4', 'Cần quản lý trả lời', 'C.13', false]);
});
test('ca nhẹ giữ nguyên bước, thành sự cố thì đổi lý do; gói rỗng là ca rất gấp', async () => {
  says = { stage: '4', problem: 'none', situation: 'C.13' }; mock.buyer('102', 'let me talk to someone'); await until(() => conv('102').draft && conv('102').status !== 'thinking'); const c = conv('102');
  assert.equal(c.case.reason, 'Cần quản lý trả lời'); assert.equal(c.case.sit, 'C.13'); assert.equal(c.step, '4'); assert.equal(c.case.urgent, false); assert.match(buildPrompt(prompts.at(-1)).user, /<orders>/);
  says = { stage: '5', problem: 'damaged_or_wrong', situation: '5.5' }; mock.buyer('102', 'the bag had nothing inside'); await until(() => c.case.reason === 'Hàng lỗi, sai hàng' && c.status !== 'thinking'); assert.equal(c.case.sit, '5.5'); assert.equal(c.case.urgent, true); assert.equal(c.step, '5'); assert.equal(c.past, undefined);
  await care('102', { action: 'save', reason: 'Khác' }); assert.equal(c.case.sit, ''); assert.equal(c.case.urgent, false);
});
test('đóng ca nhẹ không đưa khách sang bước 6', async () => {
  says = { stage: '4', problem: 'none', situation: '4.5' }; mock.buyer('102', 'one star from me'); await until(() => conv('102').draft && conv('102').status !== 'thinking'); const c = conv('102'); assert.equal(c.case.reason, 'Cần quản lý trả lời');
  await app.engine.send('102', 'What went wrong?'); await care('102', { action: 'close' }); assert.equal(c.step, '4'); await app.engine.ordersOf('102'); assert.equal(c.step, '4'); assert.ok(c.case.closedAt);
  await wait(1100); mock.buyer('102', 'the color is dull'); await until(() => c.draft && c.status !== 'thinking'); assert.ok(!/<case>/.test(buildPrompt(prompts.at(-1)).user)); assert.equal(c.past.length, 1); assert.ok(!c.case.closedAt);
});

const DAYS = 86_400;
const phone = async () => { const got = []; let code = 200; const s = http.createServer((q, r) => { let b = ''; q.on('data', (d) => { b += d; }); q.on('end', () => { got.push(JSON.parse(b)); r.writeHead(code); r.end('{}'); }); }); await new Promise((ok) => s.listen(0, '127.0.0.1', ok));
  return { got, url: `http://127.0.0.1:${s.address().port}`, fail: (c) => { code = c; }, close: () => { s.closeAllConnections(); return new Promise((ok) => s.close(ok)); } }; };

test('báo cáo: tỷ lệ 24 giờ tính cả bot và khách bị bỏ quá hạn', () => {
  const t = 10_000_000, k = (o) => ({ reason: 'Sai size', at: t - 2 * DAYS, closedAt: 0, order: { name: 'Áo A', item: 'Áo A' }, ...o }), c = (id, o) => ({ id, shopId: 's1', status: 'sent', since: 0, available: true, ...o });
  const convs = [c('1', { case: k() }), c('2', { case: k({ closedAt: t - DAYS }), past: [k({ at: t - 40 * DAYS, closedAt: t - 39 * DAYS })] }), c('3', { case: k({ reason: 'Hàng lỗi, sai hàng' }) }), c('4', { case: k({ order: { item: '2 món' } }) }),
    c('5', { status: 'waiting', since: t - 2 * DAYS }), c('6', { status: 'waiting', since: t - 60 }), c('7', { status: 'waiting', since: t - 30 * DAYS }), c('8', { status: 'idle', since: t - 2 * DAYS })];
  const replies = [{ t: t - 100, shop: 's1', wait: 20, by: 'bot' }, { t: t - 90, shop: 's1', wait: 40, by: 'ai' }, { t: t - 80, shop: 's2', wait: 25 * 3600, by: 'out' }, { t: t - 9 * DAYS, shop: 's1', wait: 5, by: 'me' }];
  const r = buildReport({ convs, replies, shops: { s1: 'Shop 1', s2: 'Shop 2' }, start: t - 20 * DAYS, days: 7 }, t);
  assert.equal(r.total, 4); assert.equal(r.rate, 50); assert.equal(r.overdue, 2); assert.equal(r.wait, 40); assert.deepEqual(r.by, [['bot', 1], ['ai', 1], ['out', 1]]);
  assert.equal(r.opened, 4); assert.equal(r.closed, 1); assert.equal(r.open, 3); assert.deepEqual(r.reasons[0], ['Sai size', 3]); assert.deepEqual(r.items, [{ name: 'Áo A', shop: 'Shop 1', people: 3, why: 'Sai size' }]);
  assert.deepEqual(r.shops.find((s) => s.shop === 'Shop 1'), { shop: 'Shop 1', replies: 2, late: 1, cases: 4, open: 3 });
  assert.equal(buildReport({ convs: [], replies: [], shops: {}, start: t, days: 7 }, t).rate, null);
});
test('báo cáo ghi mỗi lượt trả lời đúng một lần, đúng người trả lời', async () => {
  const e = app.engine, by = () => e.store.replies.map((r) => r.by);
  mock.buyer('101', 'Where is my order?'); await until(() => conv('101').status === 'draft'); await e.send('101', conv('101').draft.text); await wait(300); assert.deepEqual(by(), ['aiok']);
  await wait(1100); mock.buyer('102', 'hello there'); await until(() => conv('102').draft); mock.staff('102', 'Hi, answered elsewhere'); await until(() => conv('102').status === 'sent'); assert.deepEqual(by(), ['aiok', 'out']);
  e.updateSettings({ defaultMode: 'auto' }); mock.buyer('103', 'Where is my order?'); await until(() => mock.sent.some((s) => s.id === '103')); await until(() => by().length === 3); assert.equal(by()[2], 'ai');
  assert.ok(!JSON.stringify(e.store.replies).includes('demo')); const r = await (await fetch('http://127.0.0.1:4801/api/report?days=7')).json(); assert.equal(r.days, 7); assert.ok(r.total >= 3); assert.ok(r.shops.length);
  e.store.flush(); assert.equal(new Store(dir).replies.length, 3);
});
test('bot trả lời thì tính là đã trả lời: hết đếm hạn, có trong báo cáo, kể cả khi app vẫn soạn thêm', async () => {
  const e = app.engine; mock.buyer('105', 'Do you ship to Texas?', 'TEXT', { silent: true, time: NOW() - 5 }); mock.robot('105', 'Yes, we ship to Texas and all other US states.', { live: true });
  await until(() => conv('105').latest.role === 'ROBOT'); conv('105').since = NOW() - 30 * 3600; conv('105').status = 'waiting'; e.updateSettings({ yieldBot: false, defaultMode: 'off' });
  await e.history('105', { fresh: true }); assert.equal(conv('105').since, 0); assert.deepEqual(e.store.replies.map((r) => r.by), ['bot']);
  await e.history('105', { fresh: true }); assert.equal(e.store.replies.length, 1); assert.equal(e.report(7).overdue, 0);
});
test('khách im lặng: chỉ tính ca shop đã hỏi, nhắc xong thì ghi nhớ', async () => {
  mock.buyer('102', 'The blazer came broken, I want a refund'); await until(() => conv('102').draft && conv('102').case); const c = conv('102'), e = app.engine;
  await e.send('102', 'Sorry. We are checking it.'); assert.equal(c.asked, 0);
  await e.send('102', 'Could you send a photo of it?'); assert.ok(c.asked); assert.equal(c.nudged, undefined);
  c.latest.time = NOW() - 30 * 3600; e.touch(c); await e.send('102', 'Just checking in.'); assert.equal(c.nudged, c.case.at); assert.ok(c.asked > NOW() - 60);
  mock.buyer('102', 'here you go'); await until(() => c.latest.role === 'BUYER'); assert.equal(c.asked, 0);
});
test('báo ra điện thoại: mặc định tắt, gộp tin, không lộ tên khách, lỗi thì gửi lại', async () => {
  const p = await phone(), a = app.accounts.alert; Object.assign(a, { url: p.url, waitMs: 60, retryMs: 60 });
  try {
    const post = async (path, b = {}) => { const r = await fetch(`http://127.0.0.1:4801${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b) }); return { code: r.status, ...(await r.json()) }; };
    assert.equal(app.accounts.snapshot().alert.on, false); assert.equal((await post('/api/alert/test')).code, 400); assert.equal(a.push('x'), false);
    const s = await post('/api/alert', { on: true }); assert.match(s.topic, /^cskh-[a-z2-9]{16}$/); assert.equal((await post('/api/alert/test')).code, 200); assert.equal(p.got.length, 1); assert.equal(p.got[0].topic, s.topic);
    says = { stage: '5', problem: 'health', situation: '5.17' }; mock.buyer('102', 'this gave me a rash'); await until(() => p.got.length === 2); const c = conv('102');
    assert.match(p.got[1].message, /ca rất gấp, liên quan sức khỏe/); assert.ok(!p.got[1].message.includes(c.buyer.name)); assert.ok(!/rash/.test(p.got[1].message)); app.engine.touch(c); await wait(150); assert.equal(p.got.length, 2);
    a.push('một'); a.push('hai'); a.push('một'); await until(() => p.got.length === 3); assert.equal(p.got[2].message, 'một\nhai');
    p.fail(500); a.push('ba'); await until(() => a.error); p.fail(200); await until(() => !a.error); assert.equal(p.got.at(-1).message, 'ba');
    assert.notEqual((await post('/api/alert', { renew: true })).topic, s.topic); assert.equal((await post('/api/alert', { on: false })).on, false); assert.equal(new Alert(dir).s.on, false);
  } finally { await p.close(); }
});
test('khách nằm chờ từ trước mà bot đã trả lời thì ra khỏi danh sách chờ, mỗi tin chỉ xem một lần', async () => {
  const e = app.engine; e.updateSettings({ defaultMode: 'off' }); const old = NOW() - 130_000; // mới hơn tin có sẵn của addOld
  mock.addOld(4); const put = (id, text, answer) => { mock.buyer(id, text, 'TEXT', { silent: true, time: old }); if (answer) mock.robot(id, answer, { time: old + 8 }); };
  put('90', 'where is my order', 'It is in Dallas.'); put('91', 'please cancel my order', 'You can cancel it in the app.'); put('92', 'where is my order', 'Hi! How can we help you?'); put('93', 'where is my order');
  await e.catchUp(); for (const id of ['90', '91', '92', '93']) { const c = conv(id); c.status = 'waiting'; c.since = old; c.looked = ''; }
  await e.dropAnswered(); assert.deepEqual(['90', '91', '92', '93'].map((id) => conv(id).status), ['sent', 'sent', 'waiting', 'waiting']);
  assert.equal(conv('90').since, 0); assert.ok(!conv('90').case); assert.equal(conv('91').case.reason, 'Hủy đơn'); assert.equal(conv('92').case, undefined);
  const n = e.client.requestsLastHour(); await e.dropAnswered(); assert.equal(e.client.requestsLastHour(), n); assert.equal(mock.sent.length, 0);
  await care('91', { action: 'close' }); conv('91').status = 'waiting'; conv('91').looked = ''; await e.dropAnswered(); assert.equal(conv('91').status, 'sent'); assert.ok(conv('91').case.closedAt); // đã đóng thì không mở lại
});
