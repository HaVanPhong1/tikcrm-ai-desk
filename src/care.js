// Kế hoạch chăm sóc khách: hạn trả lời, bước của khách, ca sự cố. Chỉ tính toán, không gọi mạng.
import { checkInput } from './guard.js';
import { SITUATIONS, URGENT } from './playbook.js';
import { isBotAnswer, isAutoStaff, isDelivered, isSystem } from './normalize.js';

export const DAY = 86_400;
export const STEPS = ['1', '2', '3', '4', '5', '6']; // hỏi trước khi mua, vừa đặt, chờ giao, đã nhận được hàng, có sự cố, sau xử lý
const now = () => Math.floor(Date.now() / 1000);

// Khách chờ từ lúc nào: tin đầu tiên kể từ câu trả lời thật gần nhất của shop hoặc bot. 0 = không ai chờ.
export function waitingSince(messages) {
  let since = 0, last = 0;
  for (const m of messages) {
    if (!m.visible || isSystem(m)) continue;
    if (m.role === 'BUYER') { since ||= m.time; last = m.time; }
    else if (m.role === 'CUSTOMER_SERVICE' ? !isAutoStaff(m) : isBotAnswer(m) && m.time - last <= 90) since = 0;
  }
  return since;
}

// Từ khóa nhận ra sự cố nằm ở guard.js. Xếp theo mức nặng, vì mỗi ca chỉ có một lý do.
const PROBLEMS = [['Khiếu nại nghiêm trọng', 'Khiếu nại nghiêm trọng'], ['Liên quan sức khỏe', 'Liên quan sức khỏe'], ['Hàng lỗi / sai hàng', 'Hàng lỗi, sai hàng'], ['Chưa nhận / mất hàng', 'Chưa nhận được hàng'],
  ['Hoàn tiền / đổi trả', 'Hoàn tiền, đổi trả'], ['Hủy đơn', 'Hủy đơn'], ['Đổi địa chỉ', 'Đổi địa chỉ']];
// Việc cần quản lý làm nhưng không phải sự cố: có ca để theo dõi, khách vẫn ở bước cũ
export const SOFT = ['Việc về đơn hàng', 'Cần bổ sung thông tin', 'Cần quản lý trả lời'];
export const REASONS = [...PROBLEMS.map(([, r]) => r), 'Sai size', 'Giao chậm', ...SOFT, 'Khác'];
const SERIOUS = REASONS.slice(0, 2), ORDER_JOBS = ['Hủy đơn', 'Đổi địa chỉ'];
export const isUrgent = (k) => SERIOUS.includes(k.reason) || URGENT.has(k.sit);
// Ca này có đưa khách sang bước 5 không
export const isProblem = (reason, step) => !SOFT.includes(reason) && !(ORDER_JOBS.includes(reason) && ['2', '3'].includes(step));

// Ca đang mở, tin cuối là shop hỏi khách hoặc xin ảnh: đang tới lượt khách. Trả về giờ shop hỏi.
const ASKS = /\?|\b(photo|picture|pic|screenshot|foto|imagen)(s|es)?\b/i;
export function askedAt(c) {
  const m = c.latest; if (!c.case || c.case.closedAt || m?.role !== 'CUSTOMER_SERVICE' || isSystem(m) || isAutoStaff(m)) return 0;
  return c.nudged === c.case.at || ASKS.test(m.text) ? m.time : 0;
}

// Đơn mới nhất còn hiệu lực
export const newest = (orders) => [...(orders || [])].filter((o) => !o.cancelledAt && o.status !== 'CANCELLED').sort((a, b) => b.time - a.time)[0];
const shipped = (o) => !!o.shippedAt || ['IN_TRANSIT', 'PARTIALLY_SHIPPING'].includes(o.status) || isDelivered(o);

// orders: null = tra lỗi, [] = khách chưa có đơn. Trả về '' nếu không phải sự cố.
export function problemOf(batch, orders, t = now()) {
  const flags = checkInput(batch), found = PROBLEMS.filter(([f]) => flags.includes(f)).map(([, r]) => r);
  if (found.some((r) => SERIOUS.includes(r)) || !orders) return found[0] || '';
  if (!orders.length) return ''; // chưa mua mà hỏi chính sách đổi trả thì không phải sự cố
  const o = newest(orders);
  // Hàng còn trong hạn giao mà khách nói chưa tới: đó là câu hỏi vận chuyển
  return found.filter((r) => r !== 'Chưa nhận được hàng' || !o || isDelivered(o) || (o.deliverBy > 0 && o.deliverBy < t))[0] || '';
}

// Bước của khách; '' khi không tra được đơn, để người xem
export function stepOf({ orders, kase, batch = [] }, t = now()) {
  const o = newest(orders); if (SOFT.includes(kase?.reason)) kase = null;
  if (kase && !kase.closedAt && !(ORDER_JOBS.includes(kase.reason) && o && !shipped(o))) return '5';
  if (kase?.closedAt && t - kase.closedAt < 14 * DAY) return '6';
  if (!orders) return '';
  const cards = batch.filter((m) => m.type === 'PRODUCT_CARD').map((m) => String(m.content.product_id || '')), bought = orders.flatMap((x) => x.items.map((i) => i.productId));
  if (!o || cards.some((id) => id && !bought.includes(id))) return '1';
  return factStep(o);
}
const factStep = (o) => (isDelivered(o) ? '4' : shipped(o) ? '3' : '2');

// Mã sự cố AI trả về, đổi sang lý do của ca
const AI_REASON = { serious: 'Khiếu nại nghiêm trọng', health: 'Liên quan sức khỏe', damaged_or_wrong: 'Hàng lỗi, sai hàng', not_received: 'Chưa nhận được hàng', refund_or_return: 'Hoàn tiền, đổi trả', cancel: 'Hủy đơn', address: 'Đổi địa chỉ', size: 'Sai size', late: 'Giao chậm', other: 'Khác' };
/* AI đọc hiểu khách đang nói về đơn nào, ở bước nào; app kiểm lại bằng đơn thật.
   doubt = AI và dữ liệu không khớp: vẫn hiện bước nhưng không tự gửi, chờ người xem. */
export function judge({ ai, orders, batch = [], kase }, t = now()) {
  const s = SITUATIONS[ai?.sit], rule = () => ({ sit: '', step: stepOf({ orders, batch, kase }, t), reason: problemOf(batch, orders, t), orderId: newest(orders)?.id || '', doubt: '', by: 'rule' });
  if (!ai?.step) return rule();
  const live = (orders || []).filter((o) => !o.cancelledAt && o.status !== 'CANCELLED'), o = (orders || []).find((x) => x.id === ai.orderId) || (live.length === 1 && ai.step !== '1' ? live[0] : null);
  const words = problemOf(batch, orders, t), out = { step: ai.step, reason: '', orderId: o?.id || '', doubt: '', by: 'ai', why: ai.why || '', sit: s ? ai.sit : '' };
  let reason = AI_REASON[ai.problem] || (ai.step === '5' ? (s?.reason && !SOFT.includes(s.reason) ? s.reason : 'Khác') : '');
  if (reason && ai.step !== '5' && isProblem(reason, ai.step)) { out.doubt = 'AI chưa chắc đây có phải sự cố'; reason = ''; }
  // Hàng còn trong hạn giao thì chưa phải mất hàng hay giao chậm
  if (['Chưa nhận được hàng', 'Giao chậm'].includes(reason) && o && !isDelivered(o) && o.deliverBy > t) { reason = ''; out.sit = ''; out.step = factStep(o); }
  if (SERIOUS.includes(words) && !SERIOUS.includes(reason)) { reason = words; out.step = '5'; }
  else if (words && !reason) out.doubt ||= `Tin có từ khóa "${words}" nhưng AI không coi là sự cố`;
  // Tình huống trong kế hoạch cần quản lý làm tiếp thì cũng mở ca, khách không sang bước 5
  if (!reason && out.sit && s.reason && (s.always || ai.human) && !isProblem(s.reason, out.step)) reason = s.reason;
  out.reason = reason;
  if (reason && isProblem(reason, out.step)) out.step = '5';
  if (['2', '3', '4'].includes(out.step)) {
    if (!orders) out.doubt ||= 'Không tra được đơn hàng để kiểm lại';
    else if (!o) out.doubt ||= live.length > 1 ? 'Khách có nhiều đơn, chưa rõ đang nói đơn nào' : 'Không thấy đơn nào còn hiệu lực';
    else if (o.cancelledAt || o.status === 'CANCELLED') out.doubt ||= 'Đơn khách nhắc tới đã hủy';
    else if (factStep(o) !== out.step) { // khách nói đã nhận mà vận đơn chưa cập nhật: tin khách, nhưng để người xem
      if (!(out.step === '4' && shipped(o))) out.step = factStep(o);
      out.doubt ||= 'Lời khách và trạng thái đơn không khớp';
    }
  }
  return out;
}

// Vài dòng về đơn để người quyết khỏi phải mở lại
export function orderBrief(orders, id) {
  const o = (orders || []).find((x) => x.id === id) || newest(orders); if (!o) return null;
  const r = o.returns?.[0];
  const names = [...new Set(o.items.map((i) => i.name))];
  return { id: o.id, status: o.status, name: names.length === 1 ? names[0].slice(0, 80) : '', item: o.items.length === 1 ? o.items[0].name.slice(0, 80) : `${o.items.length} món`, total: `${o.total} ${o.currency}`.trim(), deliverBy: o.deliverBy, deliveredAt: o.deliveredAt, scan: o.scans?.events[0]?.text || '', ret: r?.status || '' };
}
