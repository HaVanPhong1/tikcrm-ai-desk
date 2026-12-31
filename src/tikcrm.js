import { io } from 'socket.io-client';
import { parseJson, digArray, digToken, digObject } from './normalize.js';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export class ApiError extends Error {
  // uncertain = request có thể ĐÃ tới TikCRM (timeout, lỗi mạng, 5xx)
  constructor(message, { status = 0, uncertain = false } = {}) { super(message); this.status = status; this.uncertain = uncertain; }
}

// Lý do lỗi mà TikCRM/TikTok trả về, để biết sai ở đâu
function reason(text) {
  try { const b = parseJson(text), m = b?.data?.message || b?.message; return m ? `: ${String(m).slice(0, 200)}` : ''; } catch { return ''; }
}

export class TikCrmClient {
  constructor(cfg, { minGapMs = 250 } = {}) {
    this.cfg = cfg; this.minGapMs = minGapMs;
    this.tail = Promise.resolve(); this.times = []; this.onAuthError = () => {}; this.onRequest = () => {};
  }

  requestsLastHour() {
    const from = Date.now() - 3_600_000;
    this.times = this.times.filter((t) => t > from);
    return this.times.length;
  }

  // Mọi request xếp hàng, cách nhau tối thiểu minGapMs, để không dồn dập vào TikCRM.
  slot() {
    const turn = this.tail.then(() => { this.times.push(Date.now()); this.onRequest(); });
    this.tail = turn.then(() => sleep(this.minGapMs));
    return turn;
  }

  async post(path, body, { retry = 2 } = {}) {
    for (let attempt = 0; ; attempt++) {
      await this.slot();
      let res, text;
      try {
        res = await fetch(this.cfg.apiBase + path, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: this.cfg.authPrefix ? `${this.cfg.authPrefix} ${this.cfg.token}` : this.cfg.token,
          },
          body: JSON.stringify(body ?? {}),
          signal: AbortSignal.timeout(20_000),
        });
        text = await res.text();
      } catch {
        if (attempt < retry) { await sleep(1000 * 2 ** attempt); continue; }
        throw new ApiError('Không kết nối được TikCRM', { uncertain: true });
      }
      if (res.status === 401 || res.status === 403) {
        this.onAuthError(res.status);
        throw new ApiError(`TikCRM từ chối token (${res.status})`, { status: res.status });
      }
      if ((res.status === 429 || res.status >= 500) && attempt < retry) {
        await sleep(Math.min((Number(res.headers.get('retry-after')) || 2 ** attempt * 2) * 1000, 60_000));
        continue;
      }
      if (!res.ok) throw new ApiError(`TikCRM trả lỗi ${res.status}${reason(text)}`, { status: res.status, uncertain: res.status >= 500 });
      let json;
      try { json = text ? parseJson(text) : {}; } catch { throw new ApiError('TikCRM trả dữ liệu không phải JSON', { uncertain: true }); }
      const code = json?.code;
      if (json?.success === false || (typeof code === 'number' && code !== 0 && (code < 200 || code > 299))) {
        throw new ApiError(`TikCRM báo lỗi: ${String(json.message || code).slice(0, 200)}`, { status: res.status });
      }
      return json;
    }
  }

  // Trang quản lý đơn. Trang này còn có lệnh duyệt / từ chối hoàn tiền nên ở đây CHỈ dùng GET.
  // Là phần phụ: hỏng hay bị từ chối thì chỉ thiếu thông tin, không báo hỏng token của phần chat.
  async read(path) {
    await this.slot();
    let res, json;
    try {
      res = await fetch(this.cfg.manageBase + path, { headers: { Authorization: this.cfg.authPrefix ? `${this.cfg.authPrefix} ${this.cfg.token}` : this.cfg.token }, redirect: 'error', signal: AbortSignal.timeout(8_000) });
      json = parseJson(await res.text());
    } catch { throw new ApiError('Không đọc được trang quản lý đơn của TikCRM'); }
    if (!res.ok || !json?.data) throw new ApiError(`Trang quản lý đơn của TikCRM trả lỗi ${res.status}`, { status: res.status });
    return json.data;
  }
  async returns(orderId) {
    const { items } = await this.read(`/core/orders/returns?page=1&id=${encodeURIComponent(orderId)}`);
    if (!Array.isArray(items)) throw new ApiError('TikCRM trả dữ liệu hoàn tiền lạ');
    return items.filter((i) => String(i?.order_id) === String(orderId)); // bộ lọc của họ mà đổi thì cũng không lẫn sang đơn khác
  }
  async tracking(orderId) {
    const o = await this.read(`/core/orders/platform/${encodeURIComponent(orderId)}`);
    if (String(o.id) !== String(orderId)) throw new ApiError('TikCRM trả sai đơn');
    return o.shipment_tracking || null; // chỉ lấy hành trình, bỏ tên và địa chỉ khách
  }

  // Tải một ảnh khách gửi để đưa cho AI. Ảnh nằm ở máy chủ ảnh của TikTok nên không gửi kèm token. Không tải được thì trả null.
  async photo(url) {
    try {
      const u = new URL(url), home = new URL(this.cfg.apiBase);
      if (u.origin !== home.origin && (u.protocol !== 'https:' || !/\.(ttcdn-[a-z]+|ttcdn|tiktokcdn(-[a-z]+)?|ibyteimg|byteimg)\.com$/.test(u.hostname))) return null;
      const r = await fetch(u, { redirect: 'error', signal: AbortSignal.timeout(10_000) }), parts = []; let size = 0;
      if (!r.ok) { await r.body?.cancel(); return null; }
      for await (const p of r.body) { parts.push(p); if ((size += p.length) > 4_000_000) return null; }
      const b = Buffer.concat(parts), head = b.toString('latin1', 0, 12);
      const type = head.startsWith('\xff\xd8\xff') ? 'jpeg' : head.startsWith('\x89PNG') ? 'png' : head.startsWith('RIFF') && head.endsWith('WEBP') ? 'webp' : '';
      return type ? { type: `image/${type}`, data: b.toString('base64') } : null;
    } catch { return null; }
  }

  // Làm việc của nút "Sync Tiktok" cho MỘT shop, theo vị trí trong danh sách của TikCRM (~1 giây)
  async syncShop(index) {
    let cursor = { shop_index: index, page_token: null }, out;
    for (let page = 0; page < 5; page++) {
      const d = (await this.post('/conversations/sync-from-tiktok', { cursor }, { retry: 1 }))?.data || {}, p = d.progress;
      if (!p?.total_shops) throw new ApiError('TikCRM trả kết quả sync lạ');
      out = { id: String(p.shop?.shop_id || ''), name: String(p.shop?.suggest_name || p.shop?.name || ''), total: Number(p.total_shops) || 0, ok: !d.failed?.length };
      if (!d.cursor || d.cursor.shop_index !== index || !d.cursor.page_token) break;
      cursor = d.cursor;
    }
    return out;
  }

  async conversations({ pageToken, shopId, pageSize = 20 } = {}) {
    const b = await this.post('/conversations', { page_size: pageSize, ...(pageToken && { page_token: pageToken }), ...(shopId && { shop_id: shopId }) });
    return { items: digArray(b, 'conversations'), next: digToken(b) };
  }
  // TikTok báo lỗi 400 nếu page_size > 10, nên lấy từng trang 10 tin (mới nhất trước) rồi ghép lại
  // more(danh sách): trả về true thì lấy thêm trang cũ hơn, tối đa 40 tin
  async messages(id, shopId, limit = 20, more = () => false) {
    const out = []; let token = '';
    do {
      let b;
      try { b = await this.post(`/conversations/${encodeURIComponent(id)}/messages`, { shop_id: shopId, page_size: out.length < limit ? Math.min(10, limit - out.length) : 10, ...(token && { page_token: token }) }); }
      catch (e) { if (out.length && e.status !== 401 && e.status !== 403) break; throw e; } // đã có trang mới nhất thì vẫn dùng được
      const list = digArray(b, 'messages'), next = digToken(b);
      out.push(...list);
      if (!list.length || next === token) break;
      token = next;
    } while (token && (out.length < limit || (out.length < 40 && more(out))));
    return out;
  }
  async orders(shopId, buyerId) {
    return digArray(await this.post('/tiktok-orders/search-order-from-tiktok', { shop_id: shopId, buyer_user_id: buyerId, page_size: 5 }, { retry: 1 }), 'orders');
  }
  async product(shopId, productId) {
    return digObject(await this.post('/tiktok-products/detail-product-from-tiktok', { shop_id: shopId, product_id: productId }, { retry: 1 }), 'product');
  }
  async shops() { return digArray(await this.post('/shops', undefined, { retry: 1 }), 'shops'); }

  // Gửi tin KHÔNG tự thử lại: thử lại khi không chắc có thể khiến khách nhận 2 tin.
  sendText(id, shopId, text) {
    return this.post(`/conversations/${encodeURIComponent(id)}/send-messages`,
      { message: { type: 'TEXT', content: { content: text } }, conversationId: id, shop_id: shopId }, { retry: 0 });
  }
}

export function connectSocket(cfg, { onEvent, onStatus }) {
  const socket = io(cfg.wsUrl, {
    query: { access_token: cfg.token },
    reconnection: true, reconnectionAttempts: Infinity, reconnectionDelay: 1000, reconnectionDelayMax: 30_000,
  });
  let timer;
  socket.on('connect', () => { socket.emit('SUBSCRIBE_NEW_EVENT', {}); onStatus('connected'); });
  socket.on('connect_error', () => {
    onStatus('reconnecting');
    // Máy chủ chủ động từ chối thì socket.io không tự nối lại.
    if (!socket.active) { clearTimeout(timer); timer = setTimeout(() => socket.connect(), 30_000); }
  });
  socket.on('disconnect', (reason) => {
    onStatus('reconnecting');
    if (reason === 'io server disconnect') { clearTimeout(timer); timer = setTimeout(() => socket.connect(), 5000); }
  });
  socket.on('TIKCRM_CHAT.NEW_MESSAGE', (d) => onEvent('NEW_MESSAGE', d));
  socket.on('TIKCRM_CHAT.NEW_CONVERSATION', (d) => onEvent('NEW_CONVERSATION', d));
  return { close() { clearTimeout(timer); socket.disconnect(); } };
}
