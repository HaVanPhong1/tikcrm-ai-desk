import fs from 'node:fs';
import path from 'node:path';

const DEFAULTS = { paused: false, defaultMode: 'draft', shopModes: {}, debounceSec: 5, yieldBot: true, knowledge: '' };

// Lưu ra data/state.json: hội thoại, bản nháp, cài đặt. Lịch sử chat chỉ nằm trong RAM.
export class Store {
  constructor(dir) {
    this.file = path.join(dir, 'state.json');
    fs.mkdirSync(dir, { recursive: true });
    let s = {};
    if (fs.existsSync(this.file)) {
      try { s = JSON.parse(fs.readFileSync(this.file, 'utf8')); }
      catch { fs.renameSync(this.file, `${this.file}.hong-${Date.now()}`); }
    }
    this.firstRun = !s.convs;
    this.full = !!s.full; // đã tải hết hội thoại cũ chưa
    this.convs = new Map((s.convs || []).map((c) => [c.id, c]));
    this.shops = s.shops || {};
    this.settings = { ...DEFAULTS, ...s.settings, shopModes: { ...s.settings?.shopModes }, shopKnow: { ...s.settings?.shopKnow }, stepModes: { ...s.settings?.stepModes } }; // stepModes: bước nào AI được tự gửi, thiếu = người duyệt; shopKnow: kiến thức riêng, theo id shop
    // Bản cũ lưu sẵn mặc định 8 giây: đổi sang 5 giây đúng một lần, sau đó giữ số người dùng chọn
    if (!this.settings.rev) { if (this.settings.debounceSec === 8) this.settings.debounceSec = 5; this.settings.rev = 1; }
    this.log = s.log || [];
    this.replies = s.replies || []; // mỗi lần khách được trả lời: lúc nào, shop nào, chờ bao lâu, ai trả lời. Không có tên khách hay nội dung
    this.countedFrom = s.countedFrom || Math.floor(Date.now() / 1000);
    this.sizes = s.sizes || {}; // số đo đọc từ ảnh bảng size, theo ID ảnh
  }
  // Đóng hẳn khi chuyển tài khoản: phần còn chạy dở không được ghi đè dữ liệu nữa
  close() { this.flush(); this.closed = true; }
  save() { if (!this.closed) this.timer ??= setTimeout(() => this.flush(), 300); }
  flush() {
    clearTimeout(this.timer); this.timer = undefined;
    if (this.closed) return;
    const convs = [...this.convs.values()].sort((a, b) => (b.latest?.time || 0) - (a.latest?.time || 0)).slice(0, 2000);
    const old = Object.keys(this.sizes); if (old.length > 2000) for (const k of old.slice(0, old.length - 2000)) delete this.sizes[k];
    const tmp = `${this.file}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify({ full: this.full, convs, shops: this.shops, settings: this.settings, log: this.log, replies: this.replies, countedFrom: this.countedFrom, sizes: this.sizes }));
    fs.renameSync(tmp, this.file);
  }
}
