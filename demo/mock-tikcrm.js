// TikCRM giả lập: cùng endpoint, cùng sự kiện, dữ liệu bịa. Dùng cho bản demo và kiểm thử.
import http from 'node:http';
import { Server } from 'socket.io';

// Token dạng JWT như thật, không có chữ ký. Hai tài khoản: tài khoản 2 chỉ thấy DEMO-SHOP-04.
export const fakeToken = (_id, full_name, iat = 1) => ['demo', Buffer.from(JSON.stringify({ _id, full_name, email: `${_id}@demo.test`, iat })).toString('base64url'), 'demo'].join('.');
export const DEMO_TOKEN = fakeToken('acc1', 'Demo Một'), DEMO_TOKEN2 = fakeToken('acc2', 'Demo Hai');
const now = () => Math.floor(Date.now() / 1000);

export async function startMock(port) {
  const allShops = [['7001', 'DEMO-SHOP-01'], ['7002', 'DEMO-SHOP-02'], ['7003', 'DEMO-SHOP-03'], ['7004', 'DEMO-SHOP-04']].map(([shop_id, suggest_name]) => ({ shop_id, suggest_name, name: suggest_name }));
  const convs = new Map(), sent = [], calls = [], fail = { send: null, sync: new Set() }, onTikTok = [], photoAuth = [], api = { unread: 1, returns: [{ return_id: '1', order_id: '577000000000010200', return_status: 'BUYER_SHIPPED_ITEM', return_type: 'RETURN_AND_REFUND', reason: 'Item is too small', create_time: now() - 40000, update_time: now() - 9000, refund_amount: { currency: 'USD', refund_total: '44.85' } }] };
  let seq = 1000;
  const products = { 9001: ['Ribbed Knit Midi Dress', 32.5], 9002: ['Plaid Double Breasted Blazer', 41.9], 9003: ['Satin Tie Neck Blouse', 24.0] };

  function add(convId, role, type, content, time = now()) {
    const c = convs.get(convId);
    const m = { id: String(++seq), index: String(seq), type, content: JSON.stringify(content), create_time: time, is_visible: true,
      sender: { role, im_user_id: role === 'BUYER' ? `im${convId}` : 'cs1', nickname: role === 'BUYER' ? c.name : 'Customer Service' } };
    c.messages.push(m);
    return m;
  }
  function make(id, shopIdx, name, productId, status) {
    convs.set(id, { id, shop: allShops[shopIdx], name, messages: [], order: status && { ...(['IN_TRANSIT', 'DELIVERED'].includes(status) && { tracking_number: `92001902551559${id}000001`, shipping_provider: 'USPS', collection_time: now() - 3 * 86400 }), ...(status === 'DELIVERED' && { delivery_time: now() - 86400 }), delivery_sla_time: now() + 4 * 86400, recipient_address: { name: 'Demo Buyer', phone_number: '(+1)202-555-0147', full_address: 'United States, Texas, Dallas, 12 Demo St' }, id: `5770000000000${id}00`, status, create_time: now() - 5 * 86400, payment_method_name: 'Card',
      payment: { currency: 'USD', total_amount: String(products[productId][1] + 2.95) },
      line_items: [{ product_id: String(productId), product_name: products[productId][0], sku_name: 'Black, M', seller_sku: `DEMO-${productId}`, sale_price: String(products[productId][1]) }] } });
  }
  const view = (c) => {
    const { id, ...m } = c.messages.at(-1) || {};
    const withId = Number(id) % 2 === 0; // như thật: nhiều latest_message không có message_id
    return { conversation_id: c.id, shop_id: c.shop.shop_id, unread_count: api.unread, tiktok_user: { ...(c.id !== '102' && { user_id: `u${c.id}` }), nickname: c.name, avatar: '' },
      participants: [{ im_user_id: `im${c.id}`, role: 'BUYER', nickname: c.name, user_id: `u${c.id}` }, { im_user_id: 'cs1', role: 'CUSTOMER_SERVICE' }],
      latest_message: c.messages.length ? { ...m, ...(withId && { message_id: id }), sender: m.sender.role === 'ROBOT' ? m.sender : { im_user_id: m.sender.im_user_id } } : null }; // như thật: role phải tra qua participants
  };

  make('101', 0, 'demo_maria', 9001, 'IN_TRANSIT'); make('102', 1, 'demo_jordan', 9002, 'DELIVERED');
  make('103', 2, 'demo_lucia', 9003, 'AWAITING_SHIPMENT'); make('104', 0, 'demo_kim', 9002, null); make('105', 1, 'demo_ashley', 9001, 'IN_TRANSIT');
  for (const c of convs.values()) {
    add(c.id, 'CUSTOMER_SERVICE', 'TEXT', { content: 'Hi! Thanks for visiting our shop. How can we help?' }, now() - 90000);
  }
  add('105', 'BUYER', 'TEXT', { content: 'Hi, is this dress true to size?' }, now() - 7200);

  make('201', 3, 'demo_second', 9003, null); add('201', 'BUYER', 'TEXT', { content: 'Hello from account two' }, now() - 80000);
  const tokens = new Map([[DEMO_TOKEN, 'acc1'], [DEMO_TOKEN2, 'acc2']]), owner = (shop) => (shop.shop_id === '7004' ? 'acc2' : 'acc1');
  const push = (c) => io.to(owner(c.shop)).emit('TIKCRM_CHAT.NEW_MESSAGE', view(c));

  const server = http.createServer(async (req, res) => {
    let raw = ''; for await (const c of req) raw += c;
    const reply = (code, b) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(b)); };
    if (req.url === '/anh.png') { photoAuth.push(req.headers.authorization); res.writeHead(200, { 'Content-Type': 'image/png' }); return res.end(PNG); }
    const me = tokens.get(req.headers.authorization);
    if (!me) return reply(401, { message: 'unauthorized' });
    const shops = allShops.filter((s) => owner(s) === me), mine = [...convs.values()].filter((c) => owner(c.shop) === me);
    const b = raw ? JSON.parse(raw) : {}, p = req.url.replace('/api/v1', '');
    calls.push(p);
    let m;
    if (p.startsWith('/api/v2/')) { // trang quản lý đơn, chỉ đọc
      if (fail.manage || req.method !== 'GET') return reply(fail.manage || 405, { message: 'no' });
      if ((m = p.match(/returns\?page=1&id=(\d+)$/))) return reply(200, { code: 0, data: { items: api.returns.filter((r) => r.order_id === m[1]) } });
      const o = mine.find((c) => c.order && p.endsWith(`/platform/${c.order.id}`))?.order; if (!o) return reply(404, { message: 'not found' });
      const scan = (description, h) => ({ description, at: (now() - h * 3600) * 1000 });
      return reply(200, { data: { id: o.id, recipient_address: { name: 'SECRET NAME' }, ...(o.tracking_number && { shipment_tracking: { source: 'TikTok Shop', number: o.tracking_number, checkedAt: new Date().toISOString(), events: [scan('Departed the DALLAS TX DISTRIBUTION CENTER.', 20), scan('Arrived at the DALLAS TX DISTRIBUTION CENTER.', 31), scan('Package picked up and currently at FORT MYERS.', 70)] } }) } });
    }
    if (p === '/shops') return reply(200, { data: shops.map((shop) => ({ _id: `s${shop.shop_id}`, app_name: 'demo', shop })) });
    if (p === '/conversations/sync-from-tiktok') {
      const i = b.cursor?.shop_index || 0, shop = shops[i], bad = fail.sync.has(shop.shop_id), got = bad ? [] : onTikTok.filter((x) => convs.get(x[0]).shop === shop);
      for (const x of got) { onTikTok.splice(onTikTok.indexOf(x), 1); add(x[0], 'BUYER', 'TEXT', { content: x[1] }); }
      return reply(200, { code: 0, data: { done: i + 1 >= shops.length, cursor: i + 1 < shops.length ? { shop_index: i + 1, page_token: null } : null, progress: { shop_index: i, total_shops: shops.length, shop, synced: got.length, shop_completed: true }, success: !bad, failed: bad ? [{ shop, error: 'Tiktok Error' }] : [] } });
    }
    if (p === '/conversations') return reply(200, { data: { data: mine.sort((x, y) => (y.messages.at(-1)?.create_time || 0) - (x.messages.at(-1)?.create_time || 0)).slice(Number(b.page_token) || 0, (Number(b.page_token) || 0) + b.page_size).map(view),
      next_page_token: (Number(b.page_token) || 0) + b.page_size < mine.length ? String((Number(b.page_token) || 0) + b.page_size) : '' } });
    if ((m = p.match(/^\/conversations\/(\w+)\/messages$/))) {
      if (b.page_size > 10) return reply(400, { code: 888888, message: 'Tiktok Error', data: { code: 36009004, message: 'page_size must be <= 10' } }); // như thật
      const all = [...convs.get(m[1]).messages].reverse(), at = Number(b.page_token) || 0, end = at + b.page_size;
      return reply(200, { data: { data: { messages: all.slice(at, end), next_page_token: end < all.length ? String(end) : '' } } });
    }
    if ((m = p.match(/^\/conversations\/(\w+)\/send-messages$/))) {
      const mode = fail.send; fail.send = null;
      if (mode === 'reject') return reply(400, { message: 'blocked' });
      if (mode === 'lost') return reply(502, {});
      const msg = add(m[1], 'CUSTOMER_SERVICE', b.message.type, b.message.content); sent.push({ id: m[1], text: b.message.content.content });
      push(convs.get(m[1]));
      if (mode === 'arrived-but-502') return reply(502, {});
      return reply(200, { data: { message_id: msg.id } });
    }
    if (p === '/tiktok-orders/search-order-from-tiktok') { const c = convs.get(b.buyer_user_id.slice(1)); return reply(200, { data: { data: { orders: c?.order ? [c.order] : [] } } }); }
    if (p === '/tiktok-products/detail-product-from-tiktok') { const x = products[b.product_id]; return reply(200, { data: { data: { title: x[0], category_chains: [{ local_name: 'Women' }, { local_name: 'Dresses' }], product_attributes: [{ name: 'Material', values: [{ name: 'Cotton blend' }] }, { name: 'Country of origin', values: [{ name: 'USA' }] }], description: '<h3><b>Size Guide</b></h3><p>• Soft &amp; warm</p><p>Machine wash</p><img src="x">', size_chart: { image: { uri: `anh-${b.product_id}`, width: 1, height: 1, urls: [`http://${req.headers.host}/anh.png`] } }, skus: ['S', 'M', 'L'].map((s) => ({ sku_name: `Black, ${s}`, sale_price: String(x[1]), inventory: [{ quantity: s === 'L' ? 0 : 20 }] })) } } }); }
    reply(404, {});
  });
  const io = new Server(server);
  io.use((s, next) => { const me = tokens.get(s.handshake.query.access_token); if (!me) return next(new Error('unauthorized')); s.join(me); next(); });
  await new Promise((r) => server.listen(port, '127.0.0.1', r));

  return Object.assign(api, {
    photoAuth, sent, calls, fail, io, convs, tokens,
    tiktokOnly(id, text) { onTikTok.push([id, text]); }, // khách đã nhắn trên TikTok nhưng TikCRM chưa sync
    robot(id, content = "We've shipped your order out! You can now track your order's delivery progress.", { live = false, time } = {}) { add(id, 'ROBOT', 'TEXT', { content }, time); if (live) push(convs.get(id)); },
    handOver(id) { const m = add(id, 'SYSTEM', 'ALLOCATED_SERVICE', { content: 'The chat has been assigned to Customer Service#1' }); return m; },
    addOld(n) { for (let i = 0; i < n; i++) { make(`9${i}`, 0, `demo_old${i}`, 9001, null); add(`9${i}`, 'BUYER', 'TEXT', { content: 'old' }, now() - 200000 - i); } },
    buyer(id, content, type = 'TEXT', { silent = false, time } = {}) { const m = add(id, 'BUYER', type, typeof content === 'string' ? { content } : content, time); if (!silent) push(convs.get(id)); return m; },
    staff(id, text) { add(id, 'CUSTOMER_SERVICE', 'TEXT', { content: text }); push(convs.get(id)); },
    close() { io.disconnectSockets(true); return new Promise((r) => io.close(r)); },
  });
}

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
// AI giả lập: câu mẫu theo từ khóa, không gọi dịch vụ nào.
export const DEMO_CHART = { found: true, unit: 'inch', measured_on: 'garment', stretch: '', columns: ['US', 'Bust', 'Waist'], rows: [{ size: 'S', values: ['4', '37', '28.3'] }, { size: 'M', values: ['6', '38.6', '29.9'] }, { size: 'L', values: ['8/10', '40.9', '32.3'] }] };
export async function mockAI({ batch, orders, translate, messages, toVi, photos, readSize }) {
  await new Promise((r) => setTimeout(r, 400));
  if (readSize) return JSON.stringify(DEMO_CHART);
  if (toVi) return JSON.stringify({ items: toVi.map((t, i) => ({ n: i + 1, vi: `(bản dịch mẫu) ${t}` })) });
  if (translate) {
    const es = /hola|dónde/i.test(messages.filter((m) => m.role === 'BUYER').at(-1)?.text || '');
    return JSON.stringify({ language: es ? 'es' : 'en', text: es ? 'Hola, tu pedido sale mañana.' : 'Hi, your order ships tomorrow.', back_vi: 'Chào bạn, đơn của bạn sẽ được gửi vào ngày mai. (câu mẫu)' });
  }
  const t = batch.map((m) => m.text).join(' ').toLowerCase(), o = orders?.[0];
  const language = /dónde|hola/.test(t) ? 'es' : /onde está/.test(t) ? 'pt' : 'en';
  const out = (reply, reply_vi, customer_vi, needs_human = false, reason_vi = '') => JSON.stringify({ language, reply, reply_vi, customer_vi, needs_human, reason_vi, photo_vi: photos?.length ? 'Áo khoác kẻ bị rách ở đường may tay áo. (mô tả mẫu)' : '' });
  if (/refund|broken|damaged/.test(t)) return out("I'm so sorry about that. Our team will look into it and get back to you here.", 'Rất xin lỗi bạn. Đội ngũ shop sẽ kiểm tra và trả lời bạn tại đây.', 'Khách báo hàng có vấn đề và muốn được xử lý.', true, 'Khách yêu cầu hoàn tiền');
  if (/where|order|ship/.test(t) && ['DELIVERED', 'COMPLETED'].includes(o?.status)) return out(`Hi! Tracking shows your ${o.items[0]?.name || 'order'} was delivered. Could you check around your address?`, 'Chào bạn! Vận đơn ghi đơn của bạn đã được giao. Bạn kiểm tra quanh nhà giúp shop nhé.', 'Khách hỏi đơn hàng đang ở đâu.');
  if (/dónde|pedido/.test(t)) return out(`¡Hola! Tu pedido aparece como ${o?.status === 'AWAITING_SHIPMENT' ? 'pendiente de envío' : 'en camino'}. Te avisaremos cuando haya novedades.`, 'Chào bạn! Đơn của bạn đang chờ gửi hàng. Shop sẽ báo khi có cập nhật.', 'Khách hỏi đơn hàng đang ở đâu.');
  if (/where|order|ship/.test(t)) return out(`Hi! Your ${o?.items[0]?.name || 'order'} is on its way. You can follow the latest update in your TikTok order page.`, 'Chào bạn! Đơn của bạn đang trên đường. Bạn có thể xem cập nhật mới nhất trong trang đơn hàng TikTok.', 'Khách hỏi đơn hàng đang ở đâu.');
  if (/size|sizes/.test(t)) return out('Hi! This one comes in S, M and L. If you share your usual size, we can help you pick.', 'Chào bạn! Mẫu này có size S, M và L. Bạn cho shop biết size hay mặc để shop tư vấn nhé.', 'Khách hỏi về size.');
  return out('Thanks for your message! Our team will check and reply here soon.', 'Cảm ơn bạn đã nhắn! Shop sẽ kiểm tra và trả lời sớm.', 'Khách nhắn một nội dung chung.', true, 'Chưa đủ thông tin để trả lời');
}
