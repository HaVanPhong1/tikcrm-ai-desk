// Kiểm tra token và cấu trúc dữ liệu thật. CHỈ ĐỌC, không gửi tin, không in nội dung hay token.
import { loadConfig } from './config.js';
import { TikCrmClient } from './tikcrm.js';
import { normConversation, normMessage, normOrder, normShop, sameMsg } from './normalize.js';

const cfg = loadConfig();
if (!cfg.tikcrm.token) { console.error('Thiếu TIKCRM_ACCESS_TOKEN trong .env'); process.exit(1); }
const api = new TikCrmClient(cfg.tikcrm);
let bad = 0;
const line = (ok, name, extra = '') => { if (!ok) bad++; console.log(`${ok ? 'ĐẠT ' : 'LỖI '} ${name}${extra ? `: ${extra}` : ''}`); };
const missing = (o, keys) => keys.filter((k) => !o?.[k]);

try {
  const shops = Object.fromEntries((await api.shops()).map(normShop).filter(Boolean).map((s) => [s.id, s.name]));
  line(Object.keys(shops).length > 0, 'Danh sách shop', `${Object.keys(shops).length} shop`);
  const { items, next } = await api.conversations({ pageSize: 10 });
  line(items.length > 0, 'Danh sách hội thoại', `${items.length} mục, ${next ? 'có' : 'không có'} trang sau`);
  const c = items.map((x) => normConversation(x, shops)).find((x) => x?.available && x.latest);
  if (!c) { line(false, 'Không đọc được hội thoại nào', `trường nhận được: ${Object.keys(items[0] || {}).join(', ')}`); }
  else {
    let miss = missing(c, ['id', 'shopId', 'shopName']).concat(missing(c.buyer, ['id', 'name']).map((k) => `buyer.${k}`));
    line(!miss.length, 'Trường của hội thoại', miss.length ? `thiếu ${miss.join(', ')}` : '');
    line(c.latest.role !== 'UNKNOWN', 'Vai trò người gửi trong latest_message', c.latest.role);
    const raw = await api.messages(c.id, c.shopId, 10), msgs = raw.map((m) => normMessage(m)).filter(Boolean);
    line(msgs.length > 0, 'Lịch sử tin nhắn', `${msgs.length} tin, loại: ${[...new Set(msgs.map((m) => m.type))].join(', ')}`);
    miss = msgs[0] ? missing(msgs[0], ['id', 'type', 'time']) : ['id'];
    line(!miss.length, 'Trường của tin nhắn', miss.length ? `thiếu ${miss.join(', ')}; nhận được: ${Object.keys(raw[0] || {}).join(', ')}` : '');
    line(msgs.length > 0 && msgs.every((m) => m.role !== 'UNKNOWN'), 'Vai trò trong lịch sử', [...new Set(msgs.map((m) => m.role))].join(', '));
    line(msgs.some((m) => sameMsg(m, c.latest)), 'Tin mới nhất khớp giữa danh sách và lịch sử');
    const orders = (await api.orders(c.shopId, c.buyer.id)).map(normOrder);
    line(orders.every((o) => o.id && o.status), 'Tra cứu đơn hàng', `${orders.length} đơn`);
  }
} catch (e) { line(false, 'Gọi API', e.message); }
console.log(bad ? `\nCó ${bad} mục lỗi. Chưa nên bật ứng dụng; gửi các dòng trên để sửa (không chứa token hay nội dung chat).` : '\nCấu trúc khớp. Chạy start.bat hoặc npm start.');
process.exit(bad ? 1 : 0);
