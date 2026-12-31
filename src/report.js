// Báo cáo chăm sóc khách. Chỉ tính từ dữ liệu app đã ghi, không gọi mạng.
import { DAY } from './care.js';

// ai: AI tự gửi, aiok: AI soạn và bạn duyệt, me: bạn viết, out: người khác trả lời ngoài app, bot: bot TikCRM
export const SENDERS = ['bot', 'ai', 'aiok', 'me', 'out'];
const KEEP = 90 * DAY;
export const trimReplies = (list, t) => list.filter((r) => t - r.t < KEEP).slice(-20_000);

// Đơn nhiều món khác nhau thì không biết món nào hỏng, nên không tính. Ca cũ chưa ghi tên riêng thì lấy từ tóm tắt đơn.
const itemOf = (o) => (o ? o.name ?? (/^\d+ món$/.test(o.item) ? '' : o.item) : '');
const ITEM_REASONS = ['Hàng lỗi, sai hàng', 'Sai size', 'Liên quan sức khỏe', 'Hoàn tiền, đổi trả'];
const median = (l) => { if (!l.length) return null; const s = [...l].sort((a, b) => a - b), i = s.length >> 1; return s.length % 2 ? s[i] : Math.round((s[i - 1] + s[i]) / 2); };
const ranked = (map) => [...map].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'vi'));
const add = (map, k, n = 1) => map.set(k, (map.get(k) || 0) + n);

export function buildReport({ convs, replies, shops, start, days }, t = Math.floor(Date.now() / 1000)) {
  const from = t - days * DAY, counted = Math.max(from, start), waiting = convs.filter((c) => c.since && c.available && !['idle', 'sent'].includes(c.status));
  const mine = replies.filter((r) => r.t >= counted), late = mine.filter((r) => r.wait > DAY);
  // Khách chưa ai trả lời mà hạn 24 giờ đã hết trong kỳ thì cũng là trễ hạn
  const missed = waiting.filter((c) => c.since + DAY <= t && c.since + DAY >= counted), total = mine.length + missed.length;
  const cases = convs.flatMap((c) => [...(c.past || []), ...(c.case ? [c.case] : [])].map((k) => ({ ...k, shop: c.shopId, conv: c.id })));
  const opened = cases.filter((k) => k.at >= from), closed = cases.filter((k) => k.closedAt >= from), open = cases.filter((k) => !k.closedAt);
  const reasons = new Map(), items = new Map(), by = new Map(), rows = new Map();
  const row = (id) => { if (!rows.has(id)) rows.set(id, { shop: shops[id] || id || 'Không rõ shop', replies: 0, late: 0, cases: 0, open: 0 }); return rows.get(id); };
  for (const r of mine) { add(by, r.by); const x = row(r.shop); x.replies++; if (r.wait > DAY) x.late++; }
  for (const c of missed) row(c.shopId).late++;
  for (const k of open) row(k.shop).open++;
  for (const k of opened) {
    add(reasons, k.reason); row(k.shop).cases++;
    const name = ITEM_REASONS.includes(k.reason) && itemOf(k.order); if (!name) continue;
    const id = `${k.shop}|${name}`; if (!items.has(id)) items.set(id, { name, shop: shops[k.shop] || '', people: new Set(), why: new Map() });
    items.get(id).people.add(k.conv); add(items.get(id).why, k.reason);
  }
  return {
    days, from, start: counted, now: t, total, rate: total ? Math.floor(((total - late.length - missed.length) / total) * 1000) / 10 : null, wait: median(mine.map((r) => r.wait)),
    overdue: waiting.filter((c) => c.since + DAY <= t).length, opened: opened.length, closed: closed.length, open: open.length, closeTime: median(closed.map((k) => k.closedAt - k.at)),
    by: SENDERS.map((k) => [k, by.get(k) || 0]).filter(([, n]) => n), reasons: ranked(reasons),
    items: [...items.values()].map((x) => ({ name: x.name, shop: x.shop, people: x.people.size, why: ranked(x.why)[0][0] })).sort((a, b) => b.people - a.people).slice(0, 10),
    shops: [...rows.values()].sort((a, b) => b.late - a.late || b.cases - a.cases || b.replies - a.replies || a.shop.localeCompare(b.shop, 'vi', { numeric: true })),
  };
}
