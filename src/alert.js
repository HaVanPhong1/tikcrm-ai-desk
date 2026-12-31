// Báo ra điện thoại qua ntfy (ứng dụng miễn phí, không cần tài khoản). Mặc định tắt.
// Ai biết mã kênh đều đọc được, nên tin báo chỉ có tên shop và loại việc, không có tên khách, nội dung chat hay đơn hàng.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const newTopic = () => `cskh-${Array.from(crypto.randomBytes(16), (b) => 'abcdefghjkmnpqrstuvwxyz234567899'[b & 31]).join('')}`;

export class Alert {
  constructor(dir, { url = 'https://ntfy.sh', waitMs = 20_000, retryMs = 60_000 } = {}) {
    Object.assign(this, { file: path.join(dir, 'alert.json'), url, waitMs, retryMs, lines: [], error: '', onChange: () => {} });
    fs.mkdirSync(dir, { recursive: true });
    this.s = { on: false, topic: '' };
    if (fs.existsSync(this.file)) try { this.s = { ...this.s, ...JSON.parse(fs.readFileSync(this.file, 'utf8')) }; } catch { /* hỏng thì tạo lại */ }
  }
  public() { return { on: this.s.on, topic: this.s.topic, server: this.url, error: this.error }; }
  set({ on, renew } = {}) {
    if (typeof on === 'boolean') this.s.on = on;
    if (renew === true || (this.s.on && !this.s.topic)) this.s.topic = newTopic();
    if (!this.s.on) { this.lines = []; clearTimeout(this.timer); this.timer = null; }
    this.error = ''; fs.writeFileSync(`${this.file}.tmp`, JSON.stringify(this.s)); fs.renameSync(`${this.file}.tmp`, this.file);
    this.onChange(); return this.public();
  }
  // Gộp các việc tới gần nhau thành một tin
  push(text) {
    if (!this.s.on || this.stopped) return false;
    if (!this.lines.includes(text)) this.lines.push(text);
    this.timer ??= setTimeout(() => this.flush(0), this.waitMs); return true;
  }
  async flush(tries) {
    this.timer = null; const lines = this.lines; if (!lines.length || !this.s.on || this.stopped) return;
    this.lines = [];
    try { await this.send([...lines.slice(0, 8), ...(lines.length > 8 ? [`và ${lines.length - 8} việc khác`] : [])].join('\n')); }
    catch { if (this.stopped || !this.s.on) return; this.lines = [...lines, ...this.lines.filter((l) => !lines.includes(l))]; if (tries < 3) this.timer ??= setTimeout(() => this.flush(tries + 1), this.retryMs); else this.lines = []; }
  }
  async send(message) {
    let error = '';
    try {
      const r = await fetch(this.url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ topic: this.s.topic, title: 'Bàn trực tin nhắn', message, priority: 4 }), signal: AbortSignal.timeout(10_000), redirect: 'error' });
      if (!r.ok) error = r.status === 429 ? 'ntfy báo đã gửi quá nhiều tin trong ngày' : `ntfy trả lỗi ${r.status}`;
    } catch { error = 'Không kết nối được ntfy. Kiểm tra mạng'; }
    if (error !== this.error) { this.error = error; this.onChange(); }
    if (error) throw new Error(error);
  }
  stop() { this.stopped = true; clearTimeout(this.timer); }
}
