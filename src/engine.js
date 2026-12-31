import { EventEmitter } from 'node:events';
import { ApiError, connectSocket } from './tikcrm.js';
import { describeProduct, productFacts } from './products.js';
import { normConversation, normMessage, normOrder, botState, isAutoStaff, normReturn, normScans, normShop, sameMsg, sortMessages, unansweredBatch, isSystem, isBotAnswer, talk, TALK_MIN } from './normalize.js';
import { AIError } from './ai.js';
import { askedProduct, asksSize, chartFits, chartImage, chartProblem, normChart, sameChart } from './sizes.js';
import { SITUATIONS } from './playbook.js';
import { buildReport, trimReplies } from './report.js';
import { DAY, askedAt, REASONS, SOFT, STEPS, isProblem, isUrgent, judge, orderBrief, problemOf, waitingSince } from './care.js';
import { checkInput, checkOutput, tidy, checkDelivered, NOT_LATE, checkRefunded, NOT_REFUNDED } from './guard.js';

const since = (sec) => { const s = Math.max(0, Math.round(Date.now() / 1000 - sec)); return s < 120 ? `${s} giây` : s < 7200 ? `${Math.round(s / 60)} phút` : s < 172800 ? `${Math.round(s / 3600)} giờ` : `${Math.round(s / 86400)} ngày`; };
const MODES = ['off', 'draft', 'auto'];
export class UserError extends Error { constructor(message, code = 400) { super(message); this.code = code; } }

/* Trạng thái hội thoại:
   idle     không có gì cần làm        waiting  khách chờ, chưa có bản nháp
   thinking AI đang soạn               draft    có bản nháp, chờ duyệt
   human    cần người xử lý            sending  đang gửi
   sent     đã trả lời                 error    lỗi, cần xem lại */
export class Engine extends EventEmitter {
  constructor({ client, ai, store, cfg, alert = () => false }) {
    super();
    Object.assign(this, { client, ai, store, cfg, alert });
    this.timers = new Map(); this.busy = new Set(); this.again = new Set();
    this.queue = new Set(); // khách đang chờ, soạn lần lượt từng người
    this.msgs = new Map(); this.vi = new Map(); this.viJobs = new Map(); this.cache = new Map();
    this.conn = 'connecting'; this.authError = false; this.catching = null;
    client.onAuthError = () => { if (!this.authError) { this.authError = true; this.note('error', 'TikCRM từ chối token. Đăng nhập lại TikCRM trên web, hoặc dán token mới ở Cài đặt, mục Tài khoản TikCRM.'); this.alert('TikCRM hết phiên đăng nhập, app không nhận được tin mới'); this.pushStats(); } };
    client.onRequest = () => this.pushStats();
    // TikCRM ghi mọi tin phía shop là nhân viên, nên app tự nhớ tin nào do AI, tin nào do bạn. Tin cũ thì lấy lại từ Nhật ký.
    const old = new Map();
    for (const l of store.log) { const c = l.kind === 'out' && store.convs.get(l.id), i = c ? l.text.indexOf(`${c.buyer.name}: `) : -1;
      if (c && !c.sends && i > 0) old.set(c, [...(old.get(c) || []), { by: l.text.startsWith('AI ') ? 'ai' : 'me', at: Math.floor(l.t / 1000), text: l.text.slice(i + c.buyer.name.length + 2).trim() }]); }
    for (const [c, list] of old) c.sends = list;
    // Trạng thái dở dang từ lần chạy trước
    for (const c of store.convs.values()) {
      if (c.follow?.length) c.follow = tidy(c.follow); if (c.draft?.flags?.length) c.draft.flags = tidy(c.draft.flags);
      if (c.status === 'thinking') c.status = 'waiting';
      if (c.since === undefined && (['waiting', 'draft', 'error'].includes(c.status) || (c.status === 'human' && c.draft))) c.since = c.latest?.time || 0; // bản cũ chưa ghi giờ khách bắt đầu chờ
      if (c.status === 'sending') { c.status = 'error'; c.error = 'Ứng dụng tắt khi đang gửi. Kiểm tra trên TikCRM trước khi gửi lại.'; }
      c.asked = askedAt(c);
    }
  }

  // ---- khởi động ----
  start() {
    this.socket = connectSocket(this.cfg.tikcrm, {
      onEvent: (type, d) => this.onEvent(type, d),
      onStatus: (s) => {
        if (s === this.conn) return;
        this.conn = s; this.pushStats();
        this.note(s === 'connected' ? 'ok' : 'warn', s === 'connected' ? 'Đã kết nối realtime' : 'Mất kết nối realtime, đang nối lại');
        if (s === 'connected') this.catchUp();
      },
    });
    this.catchUp().then(() => this.syncLoop());
    this.interval = setInterval(() => this.catchUp(), this.cfg.catchUpMs);
  }
  stop() {
    this.stopped = true; clearInterval(this.interval); clearTimeout(this.syncTimer);
    // Khách đang chờ soạn dở: ghi lại để lần chạy sau soạn tiếp
    for (const id of [...this.timers.keys(), ...this.busy]) { const c = this.store.convs.get(id); if (c) c.redo = true; }
    for (const t of this.timers.values()) clearTimeout(t.timer);
    this.socket?.close(); this.store.flush();
  }
  // Dừng để chuyển tài khoản: đợi tin đang gửi có kết quả rồi mới đóng, để không báo sai và không gửi trùng
  async retire() {
    this.stop();
    for (const end = Date.now() + 45_000; Date.now() < end && [...this.store.convs.values()].some((c) => c.status === 'sending');) await new Promise((r) => setTimeout(r, 100));
    this.store.close();
  }

  // TikCRM thường chỉ có tin mới sau khi sync với TikTok, nên app tự sync đều rồi mới đọc.
  async syncLoop() {
    if (!this.cfg.syncMs || this.stopped) return;
    const t = Date.now();
    await this.syncNow();
    if (!this.stopped) this.syncTimer = setTimeout(() => this.syncLoop(), Math.max(1000, this.cfg.syncMs - (Date.now() - t)));
  }
  syncNow() { return (this.syncing ??= this.#sync().finally(() => { this.syncing = null; this.pushStats(); })); }
  async #sync() {
    const all = !this.syncShops || Date.now() - this.syncAllAt >= this.cfg.syncAllMs, seen = all ? [] : this.syncShops;
    this.pushStats();
    try {
      let total = all ? 1 : seen.length;
      for (let i = 0; i < total && !this.stopped; i++) {
        if (!all && !seen[i]?.ok) continue;
        const r = await this.client.syncShop(i);
        // Danh sách shop trên TikCRM đã đổi thứ tự: vòng sau làm lại từ đầu
        if (!all && (r.id !== seen[i].id || r.total !== seen.length)) { this.syncShops = null; break; }
        seen[i] = r; if (all) total = Math.min(r.total, 1000);
      }
      if (this.stopped) return;
      if (all) {
        const names = (l) => l.filter((s) => !s.ok).map((s) => this.store.shops[s.id] || s.name || s.id).sort(), bad = names(seen);
        if (bad.join() !== (this.syncShops ? names(this.syncShops).join() : null)) this.note(bad.length ? 'warn' : 'ok', bad.length ? `Sync TikTok: ${seen.length - bad.length}/${seen.length} shop được. ${bad.length} shop bị TikTok từ chối sync, app chỉ thấy tin mà TikCRM tự nhận được: ${bad.join(', ')}` : `Sync TikTok: đủ ${seen.length} shop`);
        this.syncShops = seen; this.syncAllAt = Date.now();
      }
      this.syncAt = Date.now(); this.syncError = false;
    } catch (e) {
      if (!this.syncError) this.note('error', `Không sync được TikTok, sẽ thử lại: ${e.message}`);
      this.syncError = true;
    }
    if (this.authError) return;
    await this.catching; await this.catchUp('sync TikTok'); // đọc tin vừa kéo về
  }

  // Hội thoại chỉ có shop_id, nên phải có danh sách shop trước khi nhận hội thoại. Gọi chồng nhau thì dùng chung một request.
  loadShops() {
    return (this.loadingShops ??= (async () => {
      for (const s of (await this.client.shops()).map(normShop)) if (s) this.addShop(s.id, s.name);
      this.shopsLoaded = true;
      this.emit('push', 'shops', this.shopList());
    })().finally(() => { this.loadingShops = null; }));
  }
  addShop(id, name) { if (id && name && this.store.shops[id] !== name) { this.store.shops[id] = String(name); this.store.save(); return true; } return false; }

  // Bù tin bị lỡ: khi vừa kết nối lại, và mỗi phút một lần. Dừng ngay khi gặp trang không có gì mới.
  catchUp(via = 'đọc danh sách') { return (this.catching ??= this.#catchUp(via).finally(() => { this.catching = null; })); }
  async #catchUp(via) {
    const baseline = this.store.firstRun;
    try {
      if (!this.shopsLoaded) await this.loadShops();
      let token = '', found = 0;
      const hidden = [], newest = Math.max(0, ...[...this.store.convs.values()].map((c) => c.latest?.time || 0));
      // Chưa tải hết mà gặp hội thoại lạ, cũ hơn những gì đã biết: đó là hội thoại cũ, không phải tin mới
      const isOld = (c) => baseline || (!this.store.full && !this.store.convs.has(String(c?.conversation_id)) && (Number(c?.latest_message?.create_time) || 0) <= newest);
      for (let page = 0; page < (baseline ? 2 : 5); page++) {
        const { items, next } = await this.client.conversations({ pageToken: token });
        const changed = items.filter((c) => {
          const old = isOld(c), isNew = this.ingest(c, { baseline: old, via });
          if (isNew && !old) hidden.push(String(c.conversation_id));
          return isNew;
        }).length;
        found += changed;
        if (!next || next === token || (!baseline && !changed)) break;
        token = next;
      }
      this.store.firstRun = false; this.catchError = ''; this.store.save();
      if (this.authError) { this.authError = false; this.pushStats(); }
      if (baseline) this.note('ok', `Đã tải ${this.store.convs.size} hội thoại gần nhất`);
      else if (found) this.note('ok', `Bù ${found} hội thoại có thay đổi`);
      if (hidden.length) await this.checkHidden(hidden, { compose: true, via });
      for (const c of this.store.convs.values()) if (c.redo && !this.stopped) { delete c.redo; if (c.status === 'waiting') this.schedule(c.id); }
      if (!this.rechecked) { // bản cũ bỏ sót các khách này, nên xem lại một lần mỗi khi mở app
        this.rechecked = true; const recent = Date.now() / 1000 - this.cfg.maxAutoAgeMs / 1000;
        await this.checkHidden([...this.store.convs.values()].filter((c) => c.status === 'human' && !c.draft && c.latest?.time >= recent).map((c) => c.id), { compose: true, via });
      }
      await this.dropAnswered();
      this.answerWaiting();
      await this.remind();
      if (!this.store.full) this.loadOlder();
    } catch (e) { // đọc mỗi phút nên lỗi giống nhau chỉ ghi một lần
      if (this.catchError !== e.message) this.note('error', `Không tải được dữ liệu từ TikCRM: ${e.message}`);
      this.catchError = e.message;
    }
  }

  // Tin hệ thống hoặc tin tự động hay nằm sau tin của khách, nên chỉ nhìn tin cuối thì sót khách đang chờ.
  // Với hội thoại chưa đọc như vậy, xem 10 tin gần nhất (1 request mỗi hội thoại).
  async checkHidden(ids, { compose = false, via = '' } = {}) {
    let found = 0;
    for (const id of ids) {
      if (this.stopped) break;
      const c = this.store.convs.get(id);
      // Cần người mà không có nháp = AI đã trả lời, chờ bạn xử lý tiếp. Khách nhắn thêm thì vẫn phải soạn.
      const covered = () => !c?.available || !((c.unread && ['idle', 'sent'].includes(c.status)) || (c.status === 'human' && !c.draft)) || ['BUYER', 'UNKNOWN', 'CUSTOMER_SERVICE'].includes(c.latest?.role);
      if (covered()) continue;
      let batch, list;
      try { list = sortMessages((await this.client.messages(id, c.shopId, 10)).map((m) => normMessage(m)).filter(Boolean)); batch = unansweredBatch(list); }
      catch (e) { if (e.status === 401 || e.status === 403) throw e; continue; }
      if (!batch.length || covered()) continue;
      if (this.botDone(list)) { if (!c.bot || c.status !== 'sent') { this.leaveToBot(c, list); this.touch(c); } continue; }
      c.status = 'waiting'; c.error = ''; c.since = waitingSince(list) || batch.at(-1).time; found++; this.touch(c);
      if (compose) { this.noteIn(c, batch.at(-1), via); this.schedule(id); }
    }
    return found;
  }

  // Tải nốt các hội thoại cũ, chỉ một lần, chạy nền. Lỗi giữa chừng thì lần quét bù sau làm lại.
  loadOlder() { return (this.loadingOlder ??= this.#loadOlder().finally(() => { this.loadingOlder = null; })); }
  async #loadOlder() {
    try {
      let token = ''; const unread = [];
      for (let page = 0; page < 100 && !this.stopped; page++) { // 2000 hội thoại, bằng giới hạn lưu của store
        const { items, next } = await this.client.conversations({ pageToken: token });
        // Hội thoại đã có thì để luồng chính lo, tránh coi tin mới là tin cũ
        for (const c of items) {
          const known = this.store.convs.get(String(c?.conversation_id));
          if (!known) this.ingest(c, { baseline: true });
          else this.fillBuyer(known, c);
          if (Number(c?.unread_count) > 0) unread.push(String(c.conversation_id));
        }
        if (!next || next === token) break;
        token = next;
      }
      const found = await this.checkHidden(unread);
      if (this.stopped) return;
      this.store.full = true; this.store.save();
      this.note('ok', `Đã tải đủ ${this.store.convs.size} hội thoại${found ? `, tìm thêm ${found} khách chưa được trả lời` : ''}`);
    } catch (e) { this.note('warn', `Chưa tải hết hội thoại cũ: ${e.message}`); }
  }

  // Dữ liệu lưu từ bản cũ có thể thiếu ID khách, mà thiếu thì không tra được đơn hàng
  fillBuyer(c, raw) {
    const b = normConversation(raw)?.buyer; let changed = false;
    for (const k of ['id', 'name', 'avatar']) if (!c.buyer[k] && b?.[k]) { c.buyer[k] = b[k]; changed = true; }
    if (changed) this.touch(c);
  }

  onEvent(type, d) {
    const raw = d?.conversation_id ? d : d?.data?.conversation_id ? d.data : null;
    if (!raw) { this.note('warn', `Nhận ${type} nhưng cấu trúc lạ, sẽ quét bù`); this.catchUp(); return; }
    // Chưa có danh sách shop thì để catchUp lo, tránh ghi nhận tin mà không soạn trả lời
    if (!this.shopsLoaded) { this.catchUp(); return; }
    this.ingest(raw, { via: 'realtime' });
  }

  // Trả về true nếu có tin mới
  ingest(raw, { baseline, via = 'đọc danh sách' }) {
    const n = normConversation(raw, this.store.shops);
    if (!n) return false;
    const old = this.store.convs.get(n.id);
    const isNew = !!n.latest && !sameMsg(n.latest, old?.latest);
    // Đã biết tin này thì giữ ID cũ, để không hiện hai lần
    if (n.latest?.id.startsWith('idx:')) {
      const known = [old?.latest, ...(this.msgs.get(n.id)?.values() || [])].find((m) => sameMsg(m, n.latest));
      if (known) n.latest.id = known.id;
    }
    if (old && n.latest && old.latest && n.latest.time < old.latest.time) return false; // sự kiện đến trễ
    // Sửa tại chỗ (không tạo object mới) vì bước soạn/gửi có thể đang giữ tham chiếu tới c.
    // Sự kiện socket có thể thiếu một phần thông tin, nên chỉ ghi đè bằng giá trị có thật.
    const c = old || { id: n.id, status: 'idle', draft: null, error: '', auto: [], latest: null, shopName: '', shopId: '', available: false, unread: 0, buyer: { id: '', name: '', avatar: '' } };
    c.latest = n.latest || c.latest; c.shopName = n.shopName || c.shopName; c.shopId = n.shopId || c.shopId;
    c.available = n.available || c.available; c.unread = n.unread;
    for (const k of ['id', 'name', 'avatar']) c.buyer[k] = n.buyer[k] || c.buyer[k];
    c.shopName ||= this.store.shops[c.shopId] || '';
    this.store.convs.set(c.id, c);
    if (this.addShop(c.shopId, c.shopName)) this.emit('push', 'shops', this.shopList());

    if (isNew) {
      const m = n.latest;
      this.msgs.get(c.id)?.set(m.id, m);
      if (m.role === 'BUYER' || m.role === 'UNKNOWN') {
        if (!isSystem(m) && m.visible && c.available) {
          c.since ||= m.time;
          if (baseline) c.status = 'waiting';
          else {
            if (!['sending', 'thinking'].includes(c.status)) { c.status = 'waiting'; c.error = ''; }
            this.noteIn(c, m, via);
            this.schedule(c.id);
          }
        }
      } else if (m.role === 'ROBOT' && ['draft', 'human'].includes(c.status) && c.draft && !c.draft.manual && this.store.settings.yieldBot) this.botLate(c);
      else if (m.role === 'CUSTOMER_SERVICE' && !isSystem(m) && !isAutoStaff(m) && c.status !== 'sending') {
        // Đã có người trả lời từ TikCRM hoặc Seller Center
        this.cancel(c.id); this.answered(c, [m]); c.error = '';
      }
      this.emit('push', 'message', { id: c.id, message: m });
    }
    this.touch(c);
    return isNew;
  }

  noteIn(c, m, via) { this.note('in', `${c.buyer.name || 'Khách'} (${c.shopName || c.shopId}): ${m.text.slice(0, 80)} [${via}, sau ${since(m.time)}]`, c.id); }

  // ---- nhường bot TikCRM ----
  botDone(messages) {
    return this.store.settings.yieldBot && botState(messages) === 'done';
  }
  // Bot trả lời rồi thì khách không còn chờ. Việc chỉ quản lý làm được (hủy đơn, đổi địa chỉ, hàng lỗi, khách gửi ảnh...) thành ca để không bị quên;
  // hoàn tiền và chưa nhận hàng thì bot tự tra được nên không mở ca.
  leaveToBot(c, messages) {
    this.cancel(c.id); this.replied(c, 'bot', this.botAt(messages)); c.draft = null; c.error = ''; c.bot = true; c.since = 0; c.status = c.follow?.length ? 'human' : 'sent';
    const batch = unansweredBatch(messages), left = checkInput(batch).filter((f) => !['Hoàn tiền / đổi trả', 'Chưa nhận / mất hàng'].includes(f)), found = problemOf(batch, null);
    if ((left.length || batch.some((m) => m.type === 'IMAGE')) && !(c.case && (!c.case.closedAt || batch.at(-1).time <= c.case.closedAt))) this.openCase(c, ['', 'Hoàn tiền, đổi trả', 'Chưa nhận được hàng'].includes(found) ? 'Cần quản lý trả lời' : found, 'app');
    this.note('ok', `Bot TikCRM đã trả lời ${c.buyer.name || 'khách'}, app không soạn nữa`, c.id);
  }
  // Khách còn nằm trong danh sách chờ mà tin cuối không phải của khách: xem bot đã trả lời chưa. Mỗi tin chỉ xem một lần.
  async dropAnswered() {
    if (!this.store.settings.yieldBot) return;
    let left = 60; const held = (c) => c.available && !c.draft?.manual && !this.busy.has(c.id) && (['waiting', 'draft', 'error'].includes(c.status) || (c.status === 'human' && !!c.draft)) && !c.uncertain;
    for (const c of [...this.store.convs.values()]) {
      if (this.stopped || !left) return;
      const id = c.latest?.id; if (!id || c.latest.role === 'BUYER' || c.looked === id || !held(c)) continue;
      left--;
      try {
        const list = sortMessages((await this.client.messages(c.id, c.shopId, 20)).map((m) => normMessage(m)).filter(Boolean));
        if (c.latest.id !== id || !held(c)) continue;
        c.looked = id; if (this.botDone(list)) { this.leaveToBot(c, list); this.touch(c); }
      } catch (e) { if (e.status === 401 || e.status === 403) throw e; }
    }
  }
  // Bot trả lời chậm, sau khi app đã soạn nháp: bỏ nháp nếu bạn chưa gửi
  async botLate(c) {
    const draft = c.draft;
    try { const list = await this.history(c.id, { fresh: true }); if (['draft', 'human'].includes(c.status) && c.draft === draft && !this.busy.has(c.id) && this.botDone(list)) { this.leaveToBot(c, list); this.touch(c); } } catch { /* lần sau */ }
  }

  // ---- gộp tin và soạn ----
  modeOf(c) { return this.store.settings.shopModes[c.shopId] || this.store.settings.defaultMode; }
  aiOn(c) { return this.ai.ready && !this.store.settings.paused && this.modeOf(c) !== 'off' && !c.mine; }
  // Tự gửi cần cả hai: shop để Tự gửi và bước của khách để AI tự làm. Chưa rõ bước thì chờ người duyệt.
  autoOn(c) { return this.aiOn(c) && this.modeOf(c) === 'auto' && this.store.settings.stepModes[c.step] === 'auto' && !c.doubt; }
  cancel(id) { clearTimeout(this.timers.get(id)?.timer); this.timers.delete(id); }

  schedule(id, hold = 0) {
    const c = this.store.convs.get(id);
    if (!c || !this.aiOn(c)) return;
    if (this.stopped) { c.redo = true; return; }
    const wait = this.store.settings.debounceSec * 1000, now = Date.now();
    const first = this.timers.get(id)?.first ?? now;
    clearTimeout(this.timers.get(id)?.timer);
    // Khách nhắn liên tục thì vẫn soạn sau tối đa 4 lần thời gian chờ
    const delay = Math.max(hold, Math.min(wait, first + wait * 4 - now));
    this.timers.set(id, { first, timer: setTimeout(() => { this.timers.delete(id); this.compose(id).catch(() => {}); }, delay) });
  }

  async history(id, { fresh = false } = {}) {
    const c = this.store.convs.get(id);
    if (!c) throw new UserError('Không tìm thấy hội thoại', 404);
    if (fresh || !this.msgs.has(id)) {
      const norm = (l) => l.map((m) => normMessage(m)).filter(Boolean);
      const list = norm(await this.client.messages(id, c.shopId, 20, (l) => talk(norm(l)).length < TALK_MIN));
      // Có ID thật rồi thì thay cho ID tạm
      const real = list.find((m) => sameMsg(m, c.latest));
      if (real) c.latest.id = real.id;
      this.msgs.delete(id);
      this.msgs.set(id, new Map(list.map((m) => [m.id, m])));
      if (this.msgs.size > 200) this.msgs.delete(this.msgs.keys().next().value);
      this.clock(c, this.sorted(id));
      this.emit('push', 'messages', { id, messages: this.sorted(id) });
    }
    return this.sorted(id);
  }
  // ---- kế hoạch chăm sóc ----
  isWaiting(c) { return !!c.since && !['idle', 'sent'].includes(c.status); }
  // Đã đọc được lịch sử thì tính lại chính xác khách chờ từ tin nào
  clock(c, messages) {
    if (!this.isWaiting(c)) return;
    const batch = unansweredBatch(messages); if (!batch.length) return;
    const since = waitingSince(messages);
    if (!since) this.replied(c, 'bot', this.botAt(messages)); // bot trả lời rồi thì hết đếm hạn, dù app vẫn soạn thêm
    if (since !== c.since) { c.since = since; this.touch(c); }
  }
  botAt(messages) { return messages.findLast((m) => m.role === 'ROBOT' && m.visible && isBotAnswer(m))?.time || 0; }
  // Ghi một lần khách được trả lời, để làm báo cáo
  replied(c, by, at) {
    if (!c.since || !at || at < c.since) return;
    const t = Math.floor(Date.now() / 1000); this.store.replies.push({ t: at, shop: c.shopId, wait: at - c.since, by });
    if (this.store.replies.length > 20_000 || t - this.store.replies[0].t > 100 * DAY) this.store.replies = trimReplies(this.store.replies, t);
  }
  report(days) { return buildReport({ convs: [...this.store.convs.values()], replies: this.store.replies, shops: this.store.shops, start: this.store.countedFrom, days }); }
  // Biết đơn hàng rồi mới xác định được bước, và khách nói "chưa tới" có phải là sự cố không
  // drafted: AI vừa soạn xong. AI quên cho biết bước thì dùng luôn cách đoán theo đơn và từ khóa
  review(c, messages, orders, drafted = false) {
    const batch = unansweredBatch(messages), last = batch.at(-1), open = c.case && !c.case.closedAt;
    const look = () => JSON.stringify([c.step, c.doubt, c.stepWhy, c.stepBy, c.sit, c.case]), was = look();
    // Lần đọc của AI còn dùng được tới khi khách nhắn thêm
    const said = messages.findLast((m) => m.role === 'BUYER' && m.visible)?.time || 0, ai = c.read && said <= c.read.at && !(c.case?.closedAt >= c.read.at) ? c.read : null, v = judge({ ai, orders, batch, kase: c.case });
    const answering = last && botState(messages) === 'wait' && Date.now() - last.time * 1000 < this.cfg.botWaitMs, soon = c.status === 'thinking' || (c.status === 'waiting' && this.aiOn(c)); // AI sắp đọc thì chưa mở ca theo từ khóa
    if (last && v.reason && !open && !['idle', 'sent'].includes(c.status) && !(c.case && last.time <= c.case.closedAt) && (ai || drafted || (!soon && !answering && Date.now() - last.time * 1000 <= this.cfg.maxAutoAgeMs && !this.botDone(messages)))) this.openCase(c, v.reason, ai ? 'ai' : 'app');
    const k = c.case && !c.case.closedAt ? c.case : null;
    if (k && v.by === 'ai' && v.reason) { // khách kể thêm: ca nhẹ thành sự cố thì đổi lý do, trừ ca bạn tự mở
      if (k.by !== 'me' && SOFT.includes(k.reason) && !SOFT.includes(v.reason)) { this.note('warn', `Ca ${k.reason} chuyển thành ${v.reason}: ${c.buyer.name || 'khách'}`, c.id); k.reason = v.reason; k.sit = v.sit; }
      else if (v.sit && (v.reason === k.reason || !k.sit)) k.sit = v.sit;
      k.urgent = isUrgent(k);
    }
    if (k && orders) k.order = orderBrief(orders, v.orderId);
    c.sit = v.sit;
    c.step = k && isProblem(k.reason, v.step) ? '5' : v.step || (orders ? '' : c.step || '');
    c.doubt = v.doubt; c.stepWhy = v.why || ''; c.stepBy = v.by;
    if (look() !== was) this.touch(c);
  }
  openCase(c, reason, by) {
    const t = Math.floor(Date.now() / 1000);
    if (c.case) c.past = [...(c.past || []), c.case].slice(-5);
    c.case = { reason, by, at: t, seen: t, want: '', notes: [], order: null, closedAt: 0, sit: '' }; c.case.urgent = isUrgent(c.case);
    this.note('warn', `Mở ca ${reason}: ${c.buyer.name || 'khách'} (${c.shopName || c.shopId})`, c.id);
  }
  async care(id, { action, reason, note } = {}) {
    const c = this.store.convs.get(id), t = Math.floor(Date.now() / 1000);
    if (!c) throw new UserError('Không tìm thấy hội thoại', 404);
    if (reason !== undefined && !REASONS.includes(reason)) throw new UserError('Lý do không hợp lệ');
    const k = c.case && !c.case.closedAt ? c.case : null;
    const write = () => { const x = String(note || '').trim().slice(0, 500); if (x) { c.case.notes = [...c.case.notes, { t, text: x }].slice(-30); c.case.seen = t; } if (reason && reason !== c.case.reason) { c.case.reason = reason; c.case.sit = ''; } c.case.urgent = isUrgent(c.case); };
    if (action === 'open') { if (k) throw new UserError('Khách này đã có ca đang mở', 409); this.openCase(c, reason || 'Khác', 'me'); write(); }
    else if (action === 'save') { if (!k) throw new UserError('Ca này đã đóng', 409); write(); }
    else if (action === 'close') { if (!k) throw new UserError('Ca này đã đóng', 409); write(); k.closedAt = t; c.follow = []; if (c.status === 'human' && !c.draft) c.status = c.since ? 'waiting' : 'sent'; this.note('ok', `Đóng ca ${k.reason}: ${c.buyer.name || 'khách'}`, id); }
    else if (action === 'reopen') { if (!c.case?.closedAt) throw new UserError('Không có ca nào để mở lại', 409); c.case.closedAt = 0; c.case.seen = t; }
    else if (action === 'mine' || action === 'ai') {
      c.mine = action === 'mine'; if (c.mine) this.cancel(id);
      this.note('ok', c.mine ? `Bạn tự xử lý ${c.buyer.name || 'khách'}, AI ngừng với khách này` : `Giao lại ${c.buyer.name || 'khách'} cho AI`, id);
      if (!c.mine && this.canAnswer(c)) this.schedule(id);
    } else throw new UserError('Không rõ việc cần làm');
    if (['open', 'close', 'reopen'].includes(action)) { try { await this.ordersOf(id); } catch { /* giữ bước cũ */ } if (action === 'close' && !SOFT.includes(c.case.reason)) { c.step = '6'; c.doubt = ''; } }
    this.touch(c); return c;
  }
  async ordersOf(id) {
    const c = this.store.convs.get(id); if (!c) throw new UserError('Không tìm thấy hội thoại', 404);
    const orders = await this.details(await this.orders(c));
    try { this.review(c, await this.history(id), orders); } catch { /* chưa đọc được tin thì vẫn hiện đơn */ }
    return orders;
  }
  // Còn dưới 6 giờ và lúc quá 24 giờ: đọc lại chat cho chắc rồi mới báo, mỗi mốc một lần
  async remind() {
    let left = 10;
    for (const c of [...this.store.convs.values()]) {
      const age = Date.now() / 1000 - (c.since || 0), stage = age >= DAY ? 2 : age >= DAY - 6 * 3600 ? 1 : 0;
      if (this.stopped || !left) return;
      if (!stage || !c.available || !this.isWaiting(c) || this.busy.has(c.id) || c.status === 'sending' || age * 1000 > this.cfg.maxAutoAgeMs || c.warned === `${c.since}:${stage}`) continue;
      left--;
      try {
        const list = await this.history(c.id, { fresh: true });
        if (this.busy.has(c.id) || ['idle', 'sent', 'sending'].includes(c.status)) continue;
        if (!unansweredBatch(list).length) { // chỉ coi là xong khi đúng nhân viên đã trả lời
          if (list.findLast((m) => m.visible && !isSystem(m) && m.role !== 'ROBOT' && !isAutoStaff(m))?.role === 'CUSTOMER_SERVICE') { this.answered(c, list); this.touch(c); } continue; }
        if (this.botDone(list)) { this.leaveToBot(c, list); this.touch(c); continue; }
        if (!this.isWaiting(c)) continue; // bot đã trả lời, chỉ còn việc của bạn
      } catch { continue; } // lần đọc sau thử lại
      const wait = Date.now() / 1000 - c.since, late = wait >= DAY; if (wait < DAY - 6 * 3600) continue; // tính lại thì thấy khách mới chờ
      c.warned = `${c.since}:${late ? 2 : 1}`;
      this.note('due', `${c.buyer.name || 'Khách'} (${c.shopName || c.shopId}) ${late ? 'đã chờ quá 24 giờ' : `còn ${Math.max(1, Math.floor((DAY - wait) / 3600))} giờ để trả lời`}`, c.id);
      this.alert(`${c.shopName || 'Một shop'}: có khách ${late ? 'chờ quá 24 giờ' : 'sắp quá 24 giờ'}`); this.touch(c);
    }
  }
  sorted(id) { return sortMessages([...(this.msgs.get(id)?.values() || [])]); }

  async cached(key, ttl, load) {
    const hit = this.cache.get(key);
    if (hit && hit.until > Date.now()) return hit.value;
    const value = await load();
    this.cache.set(key, { value, until: Date.now() + ttl });
    if (this.cache.size > 500) this.cache.delete(this.cache.keys().next().value);
    return value;
  }
  // null = tra cứu lỗi, [] = không có đơn
  async orders(c) {
    if (!c.buyer.id) return null;
    try { return await this.cached(`o:${c.shopId}:${c.buyer.id}`, 5 * 60_000, async () => (await this.client.orders(c.shopId, c.buyer.id)).map(normOrder)); }
    catch { return null; }
  }
  // Thêm yêu cầu hoàn và hành trình cho 3 đơn mới nhất. returns: null = tra lỗi, [] = không thấy yêu cầu nào.
  async details(orders) {
    const near = [...(orders || [])].filter((o) => !o.cancelledAt && o.status !== 'UNPAID').sort((a, b) => b.time - a.time).slice(0, 3);
    const get = async (key, load) => { try { return await this.cached(key, 5 * 60_000, load); } catch { this.cache.set(key, { value: null, until: Date.now() + 60_000 }); return null; } };
    return orders && Promise.all(orders.map(async (o) => {
      if (!near.includes(o)) return o;
      const [returns, scans] = await Promise.all([get(`r:${o.id}`, async () => (await this.client.returns(o.id)).map(normReturn).sort((a, b) => b.createdAt - a.createdAt)),
        o.parcels?.length && o.status !== 'COMPLETED' ? get(`t:${o.id}`, async () => normScans(await this.client.tracking(o.id), o)) : null]);
      return { ...o, returns, scans };
    }));
  }
  // Sản phẩm trong tin nhắn trước, rồi tới món khách đã mua. Tối đa 3.
  async products(c, batch, orders = [], ask = null) { // ask = tin chưa trả lời, chỉ có khi khách đang nói chuyện size
    const out = [], raw = [];
    const cards = batch.flatMap((m) => (m.type === 'PRODUCT_CARD' ? [String(m.content.product_id || '')] : m.type === 'ORDER_CARD' ? (orders || []).filter((o) => o.id === String(m.content.order_id)).flatMap((o) => o.items.map((i) => i.productId)) : [])), bought = (orders || []).slice(0, 2).flatMap((o) => o.items.map((i) => i.productId));
    for (const id of [...new Set([...cards, ...bought].filter(Boolean))].slice(0, 3)) {
      try {
        const p = await this.cached(`p:${c.shopId}:${id}`, 900_000, () => this.client.product(c.shopId, id)); // 15 phút, để tồn kho không quá cũ
        raw.push({ p, seen_in: [cards.includes(id) && 'conversation', bought.includes(id) && 'their order'].filter(Boolean).join(', ') });
        out.push({ product_id: id, title: String(p.title || ''), variants: (p.skus || []).slice(0, 30).map((s) => ({
          name: String(s.sku_name || (s.sales_attributes || []).map((a) => a.value_name).join(', ')), price: s.price?.sale_price || s.sale_price || '' })) });
      } catch { /* AI sẽ được báo là không có dữ liệu */ }
    }
    // Lần đầu gặp ảnh thì AI đọc mất vài giây. Quá 30 giây thì soạn trước, số đo để dành lần sau.
    // Chỉ món khách đang hỏi mới có số đo. Chưa chắc là món nào thì không đưa bảng nào, để AI hỏi lại.
    const asked = ask ? askedProduct({ ask, recent: [...batch].reverse(), items: out, orders }) : '';
    const charts = await Promise.all(raw.map(async ({ p }, i) => { const key = out[i].product_id === asked && chartImage(p)?.key; if (key && !this.store.sizes[key]) await Promise.race([this.readChart(p).catch(() => {}), new Promise((r) => setTimeout(r, 30_000).unref())]); return key ? this.store.sizes[key] : null; }));
    raw.forEach(({ p, seen_in }, i) => {
      const z = charts[i], bad = !!z && !!this.chartWhy(z, p), mine = out[i].product_id === asked, facts = productFacts(p, z && !bad ? z : null);
      out[i].facts = { seen_in, ...(ask && { customer_is_asking_about_this: asked ? mine : 'unclear' }), ...facts, ...(ask && !asked && facts.size_chart && { size_chart: 'not given, because it is unclear which item the customer means' }) };
      out[i].asked = mine; out[i].sized = mine && !!z && !bad; out[i].sizeCheck = bad;
    });
    return out;
  }
  // Lý do chưa được dùng số đo, rỗng = dùng được. Bạn đã lưu tay thì theo bạn.
  chartWhy(z, p) { return z.check || (z.by !== 'me' && !chartFits(z, p) ? 'size trong ảnh không khớp size đang bán' : ''); }
  // Đọc ảnh bảng size hai lần độc lập. Khớp nhau và số tăng đều thì dùng luôn, không thì chờ bạn xem lại (check = lý do).
  readChart(p, { again = false } = {}) {
    const img = chartImage(p); if (!img) return Promise.reject(new UserError('Sản phẩm này không có ảnh bảng size', 404));
    if (!again && this.store.sizes[img.key]) return Promise.resolve(this.store.sizes[img.key]);
    if (!again && (this.sizeRest?.get(img.key) || 0) > Date.now()) return Promise.reject(new UserError('Vừa đọc ảnh này không được, thử lại sau 10 phút'));
    const jobs = (this.sizeJobs ??= new Map()); if (jobs.has(img.key)) return jobs.get(img.key);
    const job = this.#readChart(p, img).catch((e) => { (this.sizeRest ??= new Map()).set(img.key, Date.now() + 600_000); this.note('warn', `Không đọc được bảng size: ${e.message}`); throw e; }).finally(() => jobs.delete(img.key));
    jobs.set(img.key, job); return job;
  }
  async #readChart(p, img) {
    if (!this.ai.ready) throw new UserError('Chưa chọn AI. Mở Cài đặt để nhập key');
    const photo = await this.client.photo(img.url); if (!photo) throw new UserError('Không tải được ảnh bảng size', 502);
    const [a, b] = (await Promise.all([this.ai.readSizes(photo), this.ai.readSizes(photo)])).map(normChart), c = a || b;
    if (!c) throw new UserError('AI không thấy bảng size trong ảnh. Model đang dùng có thể không xem được ảnh', 422);
    const check = !sameChart(a, b) ? 'hai lần đọc ra số khác nhau' : chartProblem(c), title = String(p.title || '').slice(0, 80);
    this.store.sizes[img.key] = { ...c, check, by: 'ai', at: Date.now(), title }; this.store.save();
    this.note(check ? 'warn' : 'ok', check ? `Bảng size cần bạn xem lại (${check}): ${title}` : `AI đã đọc bảng size: ${title}`);
    return this.store.sizes[img.key];
  }
  // Màn hình xem và sửa số đo
  async sizeChart(shopId, productId, { read = false, chart } = {}) {
    if (!this.store.shops[shopId]) throw new UserError('Không tìm thấy shop', 404);
    const p = await this.cached(`p:${shopId}:${productId}`, 900_000, () => this.client.product(shopId, productId)), img = chartImage(p);
    if (!img) return { title: String(p.title || ''), image: '', chart: null };
    if (read) await this.readChart(p, { again: true });
    if (chart) {
      const c = normChart({ ...chart, measured_on: chart.on }); if (!c) throw new UserError('Bảng size chưa có số đo nào');
      if (!c.unit) throw new UserError('Chọn đơn vị đo là inch hoặc cm');
      this.store.sizes[img.key] = { ...c, check: '', by: 'me', at: Date.now(), title: String(p.title || '').slice(0, 80) }; this.store.save();
    }
    const z = this.store.sizes[img.key];
    return { title: String(p.title || ''), image: img.url, chart: z ? { ...z, check: this.chartWhy(z, p) } : null };
  }

  // Sản phẩm khách hay hỏi hoặc đã mua ở shop này, để điền vào kiến thức. Chỉ đọc, không gọi AI.
  shopProducts(shopId) {
    if (!this.store.shops[shopId]) throw new UserError('Không tìm thấy shop', 404);
    if (this.gathering) throw new UserError('Đang lấy sản phẩm, đợi xong rồi thử lại', 409);
    return (this.gathering = this.#shopProducts(shopId).finally(() => { this.gathering = null; }));
  }
  async #shopProducts(shopId) {
    const time = (c) => c.latest?.time || 0, asked = (c) => (c.status !== 'idle' || c.latest?.role === 'BUYER' ? 1 : 0);
    const convs = [...this.store.convs.values()].filter((c) => c.shopId === shopId && c.available).sort((a, b) => asked(b) - asked(a) || time(b) - time(a)).slice(0, 20);
    if (!convs.length) throw new UserError('Shop này chưa có cuộc chat nào nên chưa biết khách hỏi sản phẩm gì');
    const count = new Map(); let read = 0, error;
    const each = async (list, fn) => { const q = [...list]; await Promise.all([1, 2, 3, 4].map(async () => { while (q.length && !this.stopped) await fn(q.shift()); })); };
    await each(convs, async (c) => {
      try {
        const [list, orders] = await Promise.all([this.client.messages(c.id, shopId, 20), this.orders(c)]); read++;
        const cards = list.map((m) => normMessage(m)).filter((m) => m?.type === 'PRODUCT_CARD').map((m) => String(m.content.product_id || ''));
        // Khách hỏi thẳng sản phẩm thì tính nặng hơn món nằm trong đơn
        for (const id of new Set(cards)) if (id) count.set(id, (count.get(id) || 0) + 2);
        for (const id of new Set((orders || []).flatMap((o) => o.items.map((i) => i.productId)))) if (id) count.set(id, (count.get(id) || 0) + 1);
      } catch (e) { error = e; }
    });
    if (!read) throw error || new UserError('Không đọc được cuộc chat của shop này', 502);
    const ids = [...count].sort((a, b) => b[1] - a[1]).slice(0, 8).map(([id]) => id), found = new Map();
    await each(ids, async (id) => { try { const p = describeProduct(await this.cached(`p:${shopId}:${id}`, 3_600_000, () => this.client.product(shopId, id))); if (p) found.set(id, p); } catch (e) { error = e; } });
    if (ids.length && !found.size) throw error || new UserError('Không đọc được sản phẩm của shop này', 502);
    return { products: ids.map((id) => found.get(id)).filter(Boolean), convs: read, missed: ids.length - found.size };
  }

  async compose(id, { manual = false } = {}) {
    const c = this.store.convs.get(id);
    if (!c) throw new UserError('Không tìm thấy hội thoại', 404);
    if (!this.ai.ready) throw new UserError('Chưa chọn AI. Mở Cài đặt để nhập key');
    if (c.status === 'sending') throw new UserError('Đang gửi tin, thử lại sau');
    if (this.busy.has(id)) { this.again.add(id); return; }
    this.busy.add(id); this.cancel(id);
    c.status = 'thinking'; c.error = ''; this.touch(c);
    try {
      const messages = await this.history(id, { fresh: true });
      const batch = unansweredBatch(messages);
      if (!batch.length) { this.answered(c, messages); if (manual) throw new UserError('Khách không có tin nào đang chờ trả lời'); return; }
      if (!manual && this.store.settings.yieldBot) {
        if (this.botDone(messages)) return this.leaveToBot(c, messages);
        // Chờ bot một lần cho mỗi tin; đồng hồ máy có lệch thì cũng không chờ mãi
        const last = batch.at(-1), left = Math.min(this.cfg.botWaitMs, last.time * 1000 + this.cfg.botWaitMs - Date.now());
        if (left > 0 && c.waited !== last.id && botState(messages) === 'wait') { c.waited = last.id; c.status = 'waiting'; if (!this.again.has(id)) this.schedule(id, left); return; }
      }
      const orders = await this.details(await this.orders(c)), recent = talk(messages).slice(-TALK_MIN), sizing = asksSize([...recent.filter((m) => batch.at(-1).time - m.time < 3 * 86400), ...batch]), products = await this.products(c, [...recent].reverse(), orders, sizing ? batch : null), item = products.find((p) => p.asked); // cả sản phẩm khách nhắc trước đó, mới nhất trước
      // Tin có ảnh luôn chờ bạn duyệt, kể cả ở shop Tự gửi: ảnh hay đi kèm khiếu nại và AI có thể nhìn nhầm
      const pics = batch.filter((m) => m.type === 'IMAGE'), flags = checkInput(batch), auto = () => !manual && !pics.length && this.autoOn(c);
      this.review(c, messages, orders);
      const photos = (await Promise.all(pics.slice(-4).map(async (m) => ({ id: m.id, ...(await this.client.photo(m.content.url)) })))).filter((p) => p.data);
      // Bấm Soạn lại cho cùng tin khách: đưa các bản đã soạn (tối đa 3) để AI viết khác đi, không thì nó nhận y hệt câu hỏi cũ
      const old = manual && c.draft?.forMsg === batch.at(-1).id ? c.draft : null, tried = old ? [...(old.tried || []), old.text].slice(-3) : [];
      const input = { tried, shopName: c.shopName, knowledge: this.store.settings.knowledge, shopKnowledge: this.store.settings.shopKnow[c.shopId] || '', messages, batch, orders, products, photos };
      const kase = c.case && !SOFT.includes(c.case.reason) && Date.now() / 1000 - (c.case.closedAt || Date.now() / 1000) < 14 * DAY ? c.case : null;
      if (kase) input.kase = kase;
      const read = (x) => { c.read = x.read?.step ? { ...x.read, at: batch.at(-1).time } : null; this.review(c, messages, orders, true); };
      const check = (x) => [...checkOutput(x.reply, x.contextText), ...checkDelivered(x.reply, orders), ...checkRefunded(x.reply, orders)];
      let r = await this.ai.draft(input), bad = check(r); read(r);
      // Tự gửi không có người duyệt, nên câu hứa hẹn sai thì bắt AI viết lại một lần. Nói trái với đơn đã giao thì shop nào cũng viết lại.
      if (bad.length && (auto() || bad.includes(NOT_LATE) || bad.includes(NOT_REFUNDED)) && !this.again.has(id)) { r = await this.ai.draft({ ...input, fix: bad.join('; ') }); bad = check(r); read(r); }
      if (pics.length) flags.push(r.photoVi && photos.length === pics.length ? 'Khách gửi ảnh' : r.photoVi ? 'Khách gửi ảnh, AI chỉ xem được một phần' : 'Khách gửi ảnh, AI không xem được');
      flags.push(...bad);
      if (item?.sizeCheck) flags.push('Bảng size cần bạn xem lại');
      if (r.needsHuman) flags.push(r.reason || 'AI đề nghị người xử lý');
      c.draft = { text: r.reply, lang: r.lang, vi: r.replyVi, customerVi: r.customerVi, photoVi: r.photoVi, photo: !!pics.length, size: sizing && products.length ? { id: item?.product_id || '', title: item?.title || '', used: !!item?.sized } : null, tried, manual, flags: tidy(flags), forMsg: batch.at(-1).id, at: Date.now() };
      if (c.case && !c.case.closedAt && r.customerVi && (!c.case.want || c.read?.step === '5' || checkInput(batch).length)) c.case.want = [r.customerVi, r.photoVi && `Trong ảnh: ${r.photoVi}`].filter(Boolean).join(' ');
      c.status = flags.length ? 'human' : 'draft';
      if (this.again.has(id)) return; // khách vừa nhắn thêm: soạn lại ở finally
      if (auto() && !bad.length) return await this.autoSend(c, batch.at(-1));
      this.note(flags.length ? 'warn' : 'ok', flags.length ? `Chuyển người: ${c.draft.flags.join('; ')}` : 'AI đã soạn bản nháp', id);
    } catch (e) {
      if (!(e instanceof UserError)) { c.status = 'error'; c.error = e.message; c.aiFail = e instanceof AIError && e.status !== undefined; this.note('error', `Không soạn được: ${e.message}`, id); this.ordersOf(id).catch(() => {}); }
      if (manual) throw e;
    } finally {
      this.busy.delete(id);
      if (this.again.delete(id)) { c.status = 'waiting'; this.schedule(id); }
      this.touch(c);
    }
  }

  // Bản tiếng Việt của đoạn chat. Tin đã dịch được nhớ lại, không gọi AI lần nữa.
  // only = ID một tin bất kỳ (kể cả tin của shop); bỏ trống thì dịch cả đoạn chat, tin của khách lẫn tin của shop.
  async chatVi(id, only) {
    if (!this.store.convs.has(id)) throw new UserError('Không tìm thấy hội thoại', 404);
    if (!this.ai.ready) throw new UserError('Chưa chọn AI. Mở Cài đặt để nhập key');
    const key = (m) => `${id}:${m.index || m.id}`;
    const run = async () => {
      const todo = [];
      if (only) {
        const m = (await this.history(id)).find((x) => x.id === only);
        if (!m || m.type !== 'TEXT' || !/\p{L}/u.test(m.text)) throw new UserError('Tin này không có chữ để dịch');
        if (!this.vi.has(key(m))) todo.push(m);
      } else todo.push(...(await this.history(id)).filter((m) => m.type === 'TEXT' && m.visible && /\p{L}/u.test(m.text) && !this.vi.has(key(m))));
      // Mỗi lượt gọi AI tối đa 20 tin hoặc 6000 ký tự, tin mới nhất trước
      while (todo.length) {
        const part = []; let size = 0;
        while (todo.length && part.length < 20 && (!part.length || size + todo.at(-1).text.length <= 6000)) { const m = todo.pop(); size += m.text.length; part.unshift(m); }
        (await this.ai.toVietnamese(part.map((m) => m.text))).forEach((t, i) => { if (t) this.vi.set(key(part[i]), t); });
      }
      while (this.vi.size > 5000) this.vi.delete(this.vi.keys().next().value);
    };
    // Hai lần gọi cùng lúc thì lần sau đợi lần trước, để không dịch trùng
    const job = (this.viJobs.get(id) || Promise.resolve()).catch(() => {}).then(run);
    this.viJobs.set(id, job);
    try { await job; } finally { if (this.viJobs.get(id) === job) this.viJobs.delete(id); }
    return Object.fromEntries(this.sorted(id).filter((m) => this.vi.has(key(m))).map((m) => [m.id, this.vi.get(key(m))]));
  }

  async translate(id, text) {
    if (!this.store.convs.has(id)) throw new UserError('Không tìm thấy hội thoại', 404);
    if (!this.ai.ready) throw new UserError('Chưa chọn AI. Mở Cài đặt để nhập key');
    text = String(text || '').trim();
    if (!text) throw new UserError('Chưa có nội dung để dịch');
    if (text.length > 2000) throw new UserError('Tin nhắn dài quá 2000 ký tự');
    return this.ai.translate({ text, messages: await this.history(id) });
  }

  // Khách nhắn từ trước mà chưa ai trả lời, trong hạn maxAutoAgeMs: shop Tự gửi thì trả lời, shop Chờ duyệt thì soạn nháp.
  // Vừa bật Tự gửi (shops): gồm cả khách đang có bản nháp. Các lần quét sau: chỉ khách chưa được soạn.
  answerWaiting(shops) {
    if (Date.now() < (this.queueRest || 0)) return;
    for (const c of this.store.convs.values()) if (this.canAnswer(c) && (shops ? shops.has(c.shopId) : c.status === 'waiting')) this.queue.add(c.id);
    this.answering ??= this.#answerQueue().finally(() => { this.answering = null; });
  }
  canAnswer(c) {
    const auto = !!c && this.autoOn(c);
    return !!c?.available && this.aiOn(c) && !this.timers.has(c.id) && !this.busy.has(c.id)
      && (c.status === 'waiting' || (auto && (c.status === 'draft' || (c.status === 'human' && !!c.draft)))) && Date.now() - (c.latest?.time || 0) * 1000 <= this.cfg.maxAutoAgeMs;
  }
  async #answerQueue() {
    let errors = 0;
    for (const id of this.queue) { // Set cho phép thêm khách trong lúc đang chạy
      this.queue.delete(id);
      const c = this.store.convs.get(id);
      if (this.stopped || !this.canAnswer(c)) continue; // vừa có người xử lý, hoặc đã tắt Tự gửi
      try { await this.compose(id); } catch { /* compose đã ghi lỗi */ }
      errors = c.status === 'error' ? errors + 1 : 0;
      if (errors >= 3) { this.queue.clear(); this.queueRest = Date.now() + 600_000; this.note('error', 'Dừng trả lời khách đang chờ 10 phút vì lỗi 3 lần liền'); }
    }
  }

  // AI dùng lại được: soạn lại lần lượt cho các khách bị lỡ lúc key hỏng. AI hỏng tiếp thì dừng.
  retryFailed() { this.retrying ??= this.#retryFailed().finally(() => { this.retrying = null; }); }
  async #retryFailed() {
    for (const c of [...this.store.convs.values()]) {
      if (c.status !== 'error' || !c.aiFail) continue;
      if (this.stopped || this.ai.fault || !this.aiOn(c)) continue;
      c.aiFail = false;
      try { await this.compose(c.id); } catch { /* compose đã ghi lỗi */ }
    }
  }

  // Đã có câu trả lời của shop. Nếu đó là câu AI tự gửi thì việc cần người xử lý vẫn còn.
  answered(c, messages) {
    const text = messages.findLast((m) => m.role === 'CUSTOMER_SERVICE' && !isSystem(m))?.text.trim();
    this.replied(c, 'out', messages.findLast((m) => m.role === 'CUSTOMER_SERVICE' && !isSystem(m) && !isAutoStaff(m))?.time);
    if (text !== c.autoText) c.follow = [];
    c.bot = false; c.draft = null; c.since = 0; c.status = c.follow?.length ? 'human' : 'sent';
    if (c.case) c.case.seen = Math.floor(Date.now() / 1000);
  }

  // Shop bật Tự gửi: gửi luôn, không chờ duyệt. Chỉ dừng khi gửi sẽ sai hoặc trùng.
  async autoSend(c, last) {
    const hourAgo = Date.now() - 3_600_000;
    c.auto = (c.auto || []).filter((t) => t > hourAgo);
    const hold = (why) => { c.status = 'human'; c.draft.flags.push(why); this.note('warn', `Không tự gửi: ${why}`, c.id); };
    if (this.store.settings.paused) return;
    if (Date.now() - last.time * 1000 > this.cfg.maxAutoAgeMs) return hold(`Tin đã quá ${this.cfg.maxAutoAgeMs / 86_400_000} ngày`);
    if (c.auto.length >= this.cfg.maxAutoPerHour) return hold(`Đã tự gửi ${this.cfg.maxAutoPerHour} tin trong 1 giờ`);
    // Kiểm tra lần cuối ngay trước khi gửi: có ai trả lời hoặc khách nhắn thêm không?
    const messages = await this.history(c.id, { fresh: true }), batch = unansweredBatch(messages);
    if (!batch.length) return this.answered(c, messages);
    if (this.botDone(messages)) return this.leaveToBot(c, messages);
    if (batch.at(-1).id !== last.id) { this.again.add(c.id); return; }
    if (this.stopped || !this.autoOn(c) || !c.draft) return;
    const flags = c.draft.flags;
    c.auto.push(Date.now()); c.autoText = c.draft.text.trim();
    await this.deliver(c, c.draft.text, 'AI');
    if (c.status === 'error') return;
    c.follow = tidy([...(c.follow || []), ...flags]).slice(-6);
    if (c.follow.length && c.status === 'sent') c.status = 'human';
    if (flags.length) this.note('warn', `AI đã trả lời, cần bạn xử lý tiếp: ${flags.join('; ')}`, c.id);
  }

  // ---- gửi ----
  async send(id, text, { force = false } = {}) {
    const c = this.store.convs.get(id);
    if (!c) throw new UserError('Không tìm thấy hội thoại', 404);
    if (this.stopped) throw new UserError('Đang chuyển tài khoản, tin chưa được gửi', 409);
    text = String(text || '').trim();
    if (!text) throw new UserError('Tin nhắn đang trống');
    if (text.length > 2000) throw new UserError('Tin nhắn dài quá 2000 ký tự');
    if (!c.available) throw new UserError('Shop của hội thoại này không khả dụng trên TikCRM');
    if (c.status === 'sending') throw new UserError('Đang gửi một tin khác', 409);
    if (this.busy.has(id)) throw new UserError('AI đang soạn, đợi vài giây', 409);
    if (!force && c.draft && c.latest?.role === 'BUYER' && c.latest.id !== c.draft.forMsg) throw new UserError('Khách vừa nhắn thêm sau bản nháp này', 412);
    if (!force && c.status === 'error' && c.uncertain) throw new UserError('Lần gửi trước chưa rõ kết quả. Gửi nữa có thể bị trùng', 412);
    this.cancel(id);
    await this.deliver(c, text, 'Bạn'); if (c.status !== 'error') c.follow = [];
    if (c.status === 'error') throw new UserError(c.error, 502);
  }

  async deliver(c, text, by) {
    const startedAt = Math.floor(Date.now() / 1000), lastBefore = c.latest, quiet = c.asked && startedAt - c.asked > DAY; // tin vừa gửi có thể dội về trước khi hàm này xong
    // ai = AI tự gửi; aiok = nháp của AI, bạn bấm gửi nguyên văn; me = bạn gõ hoặc đã sửa. Giao diện dùng để ghi tên người gửi.
    c.sends = [...(c.sends || []), { by: by === 'AI' ? 'ai' : text === c.draft?.text.trim() ? 'aiok' : 'me', at: startedAt, text: text.slice(0, 80).trim() }].slice(-40);
    c.bot = false; c.status = 'sending'; c.error = ''; c.uncertain = false; c.aiFail = false; this.touch(c); this.store.flush();
    let ok = false, err;
    try { await this.client.sendText(c.id, c.shopId, text); ok = true; }
    catch (e) { err = e; }
    let seen = null;
    try {
      seen = (await this.history(c.id, { fresh: true })).find((m) => m.role === 'CUSTOMER_SERVICE' && m.text.trim() === text && m.time >= startedAt - 30);
    } catch { /* gửi xong rồi, chỉ là chưa tải lại được lịch sử */ }
    if (ok || (err instanceof ApiError && err.uncertain && seen)) {
      this.replied(c, c.sends.at(-1).by, startedAt); if (quiet && c.case) c.nudged = c.case.at; // đã nhắc khách im lặng
      const newer = !!c.latest && !sameMsg(c.latest, lastBefore) && c.latest.role === 'BUYER';
      c.status = newer ? 'waiting' : 'sent'; c.draft = null; c.lastBy = by; c.since = newer ? c.latest.time : 0; if (c.case) c.case.seen = Math.floor(Date.now() / 1000);
      if (seen && !newer) c.latest = seen;
      this.note('out', `${by} đã trả lời ${c.buyer.name}: ${text.slice(0, 80)}`, c.id);
      if (newer) { if (this.busy.has(c.id)) this.again.add(c.id); else this.schedule(c.id); }
    } else {
      c.status = 'error'; c.uncertain = !!err?.uncertain;
      c.error = c.uncertain ? 'Chưa rõ tin đã tới khách chưa. Kiểm tra trên TikCRM trước khi gửi lại.' : err.message;
      this.note('error', c.error, c.id);
    }
    this.touch(c);
  }

  dismiss(id) {
    const c = this.store.convs.get(id);
    if (!c) throw new UserError('Không tìm thấy hội thoại', 404);
    if (c.status === 'sending' || this.busy.has(id)) throw new UserError('Hội thoại đang được xử lý', 409);
    this.cancel(id); c.status = 'idle'; c.since = 0; c.draft = null; c.follow = []; c.error = ''; c.uncertain = false; this.touch(c);
  }

  updateSettings(p) {
    const s = this.store.settings, isAuto = (id) => (s.shopModes[id] || s.defaultMode) === 'auto', was = new Set(Object.keys(this.store.shops).filter(isAuto));
    if (typeof p.paused === 'boolean') s.paused = p.paused;
    if (MODES.includes(p.defaultMode)) s.defaultMode = p.defaultMode;
    if (p.shopModes && typeof p.shopModes === 'object') for (const [id, m] of Object.entries(p.shopModes)) {
      if (MODES.includes(m)) s.shopModes[id] = m; else delete s.shopModes[id];
    }
    if (p.stepModes && typeof p.stepModes === 'object') for (const k of STEPS) if (['auto', 'draft'].includes(p.stepModes[k])) s.stepModes[k] = p.stepModes[k];
    if (typeof p.yieldBot === 'boolean') s.yieldBot = p.yieldBot;
    if (p.debounceSec !== undefined) s.debounceSec = Math.min(60, Math.max(1, Number(p.debounceSec) || 5));
    if (typeof p.knowledge === 'string') s.knowledge = p.knowledge.slice(0, 30_000);
    if (p.shopKnow && typeof p.shopKnow === 'object') for (const [id, t] of Object.entries(p.shopKnow)) {
      if (typeof t === 'string' && t.trim() && Object.hasOwn(this.store.shops, id)) s.shopKnow[id] = t.slice(0, 10_000); else delete s.shopKnow[id];
    }
    if (s.paused) for (const id of [...this.timers.keys()]) this.cancel(id);
    this.store.save(); this.emit('push', 'settings', s);
    const added = new Set(Object.keys(this.store.shops).filter((id) => isAuto(id) && !was.has(id)));
    if (added.size) this.answerWaiting(added);
    if (p.paused === false) this.answerWaiting();
    return s;
  }

  // ---- phát ra giao diện ----
  touch(c) {
    c.asked = askedAt(c); const k = c.case;
    if (k?.urgent && !k.closedAt && !k.alerted && k.by !== 'me' && Date.now() / 1000 - k.at < DAY && this.alert(`${c.shopName || 'Một shop'}: ca rất gấp, ${k.reason.toLowerCase()}`)) k.alerted = true;
    this.store.save(); this.emit('push', 'conv', c);
  }
  note(kind, text, id) {
    const e = { t: Date.now(), kind, text, id };
    this.store.log.unshift(e); this.store.log.length = Math.min(this.store.log.length, 200);
    this.store.save(); this.emit('push', 'log', e);
  }
  shopList() { return Object.entries(this.store.shops).map(([id, name]) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name, 'vi', { numeric: true })); }
  stats() { return { conn: this.conn, authError: this.authError, requests: this.client.requestsLastHour(),
    sync: { on: !!this.cfg.syncMs, busy: !!this.syncing, at: this.syncAt || 0, error: !!this.syncError, total: this.syncShops?.length || 0, bad: this.syncShops?.filter((s) => !s.ok).length || 0 } }; }
  pushStats() { this.statTimer ??= setTimeout(() => { this.statTimer = undefined; this.emit('push', 'stats', this.stats()); }, 200); }
  snapshot() {
    return { convs: [...this.store.convs.values()], shops: this.shopList(), settings: this.store.settings, log: this.store.log, stats: this.stats(),
      reasons: REASONS, situations: SITUATIONS, ai: this.ai.public(), demo: this.cfg.demo, autoDays: this.cfg.maxAutoAgeMs / 86_400_000 };
  }
}
