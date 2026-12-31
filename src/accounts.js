import { EventEmitter } from 'node:events';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { TikCrmClient } from './tikcrm.js';
import { Engine, UserError } from './engine.js';
import { Store } from './store.js';
import { Alert } from './alert.js';

const hash = (s) => crypto.createHash('sha256').update(s).digest('hex').slice(0, 24);

// Token TikCRM là JWT có sẵn mã, tên và email tài khoản. Chỉ đọc để nhận ra tài khoản, TikCRM mới là bên kiểm tra token.
export function accountOf(token) {
  token = String(token || '').trim();
  if (!/^[\x21-\x7e]{8,4000}$/.test(token)) return null;
  let p = {};
  try { p = JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString('utf8')) || {}; } catch { /* token không phải JWT */ }
  const id = /^[\w-]{1,64}$/.test(p._id || '') ? p._id : hash(token);
  return { id, name: String(p.full_name || p.email || 'Tài khoản TikCRM').slice(0, 80), email: String(p.email || '').slice(0, 120), token, iat: Number(p.iat) || 0 };
}

// Mỗi lúc chỉ một tài khoản chạy. Mỗi tài khoản có hội thoại, nhật ký, kiến thức và chế độ shop riêng; AI key dùng chung.
export class Accounts extends EventEmitter {
  constructor({ cfg, ai, minGapMs }) {
    super();
    Object.assign(this, { cfg, ai, minGapMs });
    this.file = path.join(cfg.dataDir, 'accounts.json');
    this.tail = Promise.resolve();
    this.alert = new Alert(cfg.dataDir, cfg.alert); this.alert.onChange = () => this.emit('push', 'alert', this.alert.public());
    ai.onChange = () => { if (ai.fault && !this.aiDown) this.alert.push('AI đang lỗi, khách mới chưa được soạn trả lời'); this.aiDown = !!ai.fault; this.emit('push', 'ai', ai.public()); if (!ai.fault) this.engine.retryFailed(); };
    let s = {};
    if (fs.existsSync(this.file)) try { s = JSON.parse(fs.readFileSync(this.file, 'utf8')); } catch { fs.renameSync(this.file, `${this.file}.hong-${Date.now()}`); }
    // root: tài khoản đầu tiên, giữ nguyên dữ liệu có sẵn ở data/state.json. env: dấu vết token trong .env lần chạy trước.
    this.s = { list: [], active: '', root: '', follow: true, web: '', env: '', ...s };
    const env = accountOf(cfg.tikcrm.token);
    if (env) {
      const changed = this.s.env !== hash(env.token);
      if (changed || !this.find(env.id)) this.remember(env);
      if (changed || !this.s.active) this.s.active = env.id;
      this.s.env = hash(env.token);
    }
    if (!this.find(this.s.active)) this.s.active = this.s.list[0]?.id || '';
    if (!this.s.active) throw new Error('Thiếu TIKCRM_ACCESS_TOKEN. Chép .env.example thành .env, điền token rồi chạy lại.\nMuốn xem thử không cần token: npm run demo');
    this.s.root ||= this.s.active;
    this.save();
    this.engine = this.make(this.s.active);
  }

  find(id) { return this.s.list.find((a) => a.id === id); }
  remember(a) { const old = this.find(a.id); if (old) Object.assign(old, a); else this.s.list.push(a); }
  save() {
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    fs.writeFileSync(`${this.file}.tmp`, JSON.stringify(this.s)); fs.renameSync(`${this.file}.tmp`, this.file);
  }
  client(token) { return new TikCrmClient({ ...this.cfg.tikcrm, token }, { minGapMs: this.minGapMs }); }
  make(id) {
    const { token } = this.find(id), dataDir = id === this.s.root ? this.cfg.dataDir : path.join(this.cfg.dataDir, `tk-${id}`);
    const client = this.client(token);
    const engine = new Engine({ cfg: { ...this.cfg, dataDir, tikcrm: client.cfg }, client, ai: this.ai, store: new Store(dataDir), alert: (text) => this.engine === engine && this.alert.push(text) });
    engine.on('push', (event, data) => { if (this.engine === engine) this.emit('push', event, data); });
    return engine;
  }
  // Không bao giờ đưa token ra giao diện
  public() { return { active: this.s.active, follow: this.s.follow, web: this.s.web, list: this.s.list.map(({ id, name, email }) => ({ id, name, email })) }; }
  snapshot() { return { ...this.engine.snapshot(), accounts: this.public(), alert: this.alert.public() }; }
  changed() { this.save(); this.emit('push', 'accounts', this.public()); }

  // Các việc đổi tài khoản làm lần lượt, không chồng nhau
  run(fn) { const job = this.tail.then(fn); this.tail = job.catch(() => {}); return job; }

  async verify(a) {
    try { await this.client(a.token).shops(); }
    catch (e) {
      if (e.uncertain || e.status === 429) throw e; // mạng lỗi: thử lại được
      throw new UserError(`TikCRM không nhận token của ${a.name}. Đăng nhập lại tài khoản này trên web TikCRM.`);
    }
  }
  // Token mới được thử trước; hỏng thì tài khoản đang chạy vẫn chạy tiếp.
  async use(a, why) {
    await this.verify(a);
    this.switching = true;
    try {
      const same = a.id === this.s.active;
      await this.engine.retire();
      this.remember(a); this.s.active = a.id;
      this.engine = this.make(a.id);
      this.engine.note('ok', same ? `Đã nhận token mới của ${a.name}` : `Chuyển sang tài khoản ${a.name}${why ? ` (${why})` : ''}`);
      this.save(); this.engine.start();
      this.emit('push', 'snapshot', this.snapshot());
    } finally { this.switching = false; }
  }

  switchTo(id) {
    return this.run(async () => {
      const a = this.find(id);
      if (!a) throw new UserError('Không tìm thấy tài khoản', 404);
      if (id !== this.s.active) await this.use(a, 'bạn chọn trong app');
    });
  }
  add(token) {
    return this.run(async () => {
      const a = accountOf(token);
      if (!a) throw new UserError('Token không đúng dạng');
      await this.use(a, 'bạn vừa thêm');
    });
  }
  remove(id) {
    return this.run(async () => {
      if (id === this.s.active) throw new UserError('Đang dùng tài khoản này. Chuyển sang tài khoản khác rồi xóa.');
      this.s.list = this.s.list.filter((a) => a.id !== id); this.changed(); // dữ liệu chat và cài đặt vẫn giữ trong thư mục data
    });
  }
  setFollow(on) {
    return this.run(async () => {
      this.s.follow = on; this.changed();
      const a = this.find(this.s.web);
      if (on && a && a.id !== this.s.active) await this.use(a, 'đang đăng nhập trên web');
    });
  }
  // Tiện ích trình duyệt báo tài khoản đang đăng nhập trên chat.tikcrm.net.
  // Chỉ chuyển khi web ĐỔI tài khoản, nên tải lại trang không đè lên lựa chọn của bạn trong app.
  fromWeb(token) {
    return this.run(async () => {
      const a = accountOf(token);
      if (!a) throw new UserError('Token không đúng dạng');
      const old = this.find(a.id), fresh = !old || (a.token !== old.token && (a.iat > old.iat || (a.id === this.s.active && this.engine.authError)));
      const best = fresh ? a : old, login = this.s.web !== a.id;
      if (a.id === this.s.active) { if (fresh) await this.use(a); }
      else if (this.s.follow && login) await this.use(best, 'đang đăng nhập trên web');
      else if (fresh) { await this.verify(a); this.remember(a); }
      if (login || fresh) { this.s.web = a.id; this.changed(); }
    });
  }

  start() { this.engine.start(); }
  stop() { this.alert.stop(); this.engine.stop(); this.engine.store.close(); }
}
