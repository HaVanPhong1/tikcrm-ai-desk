// Đưa dữ liệu TikCRM về một dạng duy nhất. Các trường lấy theo mã giao diện web TikCRM.
const SYSTEM_TYPES = new Set(['NOTIFICATION', 'ALLOCATED_SERVICE']);
export const isSystem = (m) => SYSTEM_TYPES.has(m.type);

// Số ID dài hơn 2^53 sẽ bị làm tròn nếu parse thường, nên giữ nguyên dạng chuỗi.
export function parseJson(text) {
  return JSON.parse(text, (_k, v, ctx) =>
    typeof v === 'number' && !Number.isSafeInteger(v) && /^\d+$/.test(ctx?.source || '') ? ctx.source : v);
}

export function parseContent(raw) {
  if (raw && typeof raw === 'object') return raw;
  if (typeof raw !== 'string' || !raw) return {};
  try {
    const v = parseJson(raw);
    return v && typeof v === 'object' ? v : { content: String(v) };
  } catch { return { content: raw }; }
}

const str = (v) => (v === undefined || v === null ? '' : String(v));
const seconds = (t) => { const n = Number(t) || 0; return n > 1e12 ? Math.floor(n / 1000) : n; };

export function describe(type, c) {
  switch (type) {
    case 'IMAGE': return '[Hình ảnh]';
    case 'ORDER_CARD': return `[Thẻ đơn hàng ${str(c.order_id)}]`;
    case 'LOGISTICS_CARD': return `[Thẻ vận chuyển, đơn ${str(c.order_id)}]`;
    case 'PRODUCT_CARD': return `[Thẻ sản phẩm ${str(c.product_id)}]`;
    case 'COUPON_CARD': return `[Coupon ${str(c.coupon_id)}]`;
    default: return str(c.content) || `[${type || 'Tin không rõ loại'}]`;
  }
}

export function normMessage(m, participants = []) {
  if (!m) return null;
  // latest_message có khi không kèm message_id. index là duy nhất trong một hội thoại nên dùng tạm.
  const id = str(m.message_id || m.id) || (str(m.index) && `idx:${str(m.index)}`);
  if (!id) return null;
  const s = m.sender || {};
  const p = (participants || []).find((x) => x?.im_user_id && str(x.im_user_id) === str(s.im_user_id)) || {};
  const content = parseContent(m.content);
  const type = str(m.type).toUpperCase();
  return {
    id, type, content,
    text: describe(type, content),
    time: seconds(m.create_time),
    index: str(m.index),
    visible: m.is_visible !== false,
    role: str(s.role || p.role).toUpperCase() || 'UNKNOWN',
    name: str(s.nickname || p.nickname),
  };
}

export function sortMessages(list) {
  const byIndex = (a, b) => (/^\d+$/.test(a.index) && /^\d+$/.test(b.index)
    ? (BigInt(a.index) < BigInt(b.index) ? -1 : BigInt(a.index) > BigInt(b.index) ? 1 : 0) : 0);
  return [...list].sort((a, b) => a.time - b.time || byIndex(a, b));
}

// Cùng một tin (trong cùng hội thoại), kể cả khi một bên không có ID thật
export const sameMsg = (a, b) => !!a && !!b && (a.id === b.id || (!!a.index && a.index === b.index));

// /shops trả về { shop: { shop_id, name, suggest_name... }, ... }
export function normShop(s) {
  const x = s?.shop && typeof s.shop === 'object' ? s.shop : s;
  const id = str(x?.shop_id);
  return id ? { id, name: str(x.suggest_name || x.name || x.shop_code || id) } : null;
}

// shops: { shop_id: tên } lấy từ /shops, vì hội thoại chỉ có shop_id
export function normConversation(c, shops = {}) {
  const id = str(c?.conversation_id);
  if (!id) return null;
  // tiktok_user nhiều khi thiếu user_id, nhưng participants thì có
  const u = c.tiktok_user || {}, p = (c.participants || []).find((x) => str(x?.role).toUpperCase() === 'BUYER') || {};
  return {
    id,
    shopId: str(c.shop_id),
    shopName: str(c.tts?.suggest_name || c.tts?.name || shops[str(c.shop_id)]),
    available: !!c.tts || Object.hasOwn(shops, str(c.shop_id)), // shop không còn trong tài khoản thì không trả lời được
    buyer: { id: str(u.user_id || p.user_id), name: str(u.nickname || p.nickname), avatar: str(u.avatar || p.avatar) },
    unread: Number(c.unread_count) || 0,
    latest: normMessage(c.latest_message, c.participants),
  };
}

// Một đơn có thể tách nhiều gói, mỗi gói một mã vận đơn
function parcels(o) {
  const out = new Map();
  for (const x of [...(o.line_items || []), o]) {
    const tracking = str(x.tracking_number);
    if (tracking && !out.has(tracking)) out.set(tracking, { tracking, carrier: str(x.shipping_provider_name || x.shipping_provider || o.shipping_provider) });
  }
  return [...out.values()];
}

export const isDelivered = (o) => !o.cancelledAt && (!!o.deliveredAt || ['DELIVERED', 'COMPLETED'].includes(o.status));
// Người nhận. Đơn cũ bị TikTok che bằng dấu * thì bỏ, vì đọc ra cũng vô nghĩa.
function shipTo(a) {
  const v = (x) => { const t = str(x).trim(); return /\*/.test(t) ? '' : t.slice(0, 200); };
  const out = { name: v(a?.name) || [v(a?.first_name), v(a?.last_name)].filter(Boolean).join(' '), phone: v(a?.phone_number), address: v(a?.full_address) || [a?.address_detail, a?.postal_code].map(v).filter(Boolean).join(', ') };
  return out.name || out.phone || out.address ? out : null;
}
export function normOrder(o) {
  return {
    parcels: parcels(o), shippedAt: seconds(o.collection_time), deliveredAt: seconds(o.delivery_time),
    cancelledAt: seconds(o.cancel_time), cancelReason: str(o.cancel_reason),
    // shipBy: hạn shop gửi hàng. deliverBy: hạn giao của TikTok, đo trên 132 đơn thật thì 81% giao đúng hoặc trước ngày này, nên AI dùng làm ngày dự kiến
    shipBy: seconds(o.tts_sla_time || o.rts_sla_time), deliverBy: seconds(o.delivery_sla_time),
    shipTo: shipTo(o.recipient_address),
    id: str(o.id || o.order_id), status: str(o.status), time: seconds(o.create_time),
    total: str(o.payment?.total_amount), currency: str(o.payment?.currency),
    items: (o.line_items || []).map((i) => ({
      productId: str(i.product_id), name: str(i.product_name), sku: str(i.sku_name), sellerSku: str(i.seller_sku), price: str(i.sale_price), image: str(i.sku_image),
    })),
  };
}

export function normReturn(r) {
  return { status: str(r.return_status), type: str(r.return_type), reason: str(r.reason), total: str(r.refund_amount?.refund_total), currency: str(r.refund_amount?.currency),
    createdAt: seconds(r.create_time), updatedAt: seconds(r.update_time), respondBy: seconds(r.response_deadline) };
}
// Các lần quét, mới nhất trước. Chỉ nhận khi đúng mã vận đơn của đơn này.
export function normScans(t, order) {
  if (!t?.events?.length || !order.parcels.some((p) => p.tracking === str(t.number))) return null;
  const events = t.events.map((e) => ({ text: str(e.description).slice(0, 200), at: Math.floor(new Date(e.at).getTime() / 1000) || 0 })).filter((e) => e.text && e.at).sort((a, b) => b.at - a.at).slice(0, 40);
  return events.length ? { events, checkedAt: Math.floor(new Date(t.checkedAt).getTime() / 1000) || 0 } : null;
}

// Tìm một mảng (hoặc giá trị) trong các lớp data lồng nhau: body.data.data.messages, body.data.data...
export function dig(body, keys, test) {
  let layer = [body];
  for (let d = 0; d < 4; d++) {
    for (const o of layer) for (const k of keys) if (o && typeof o === 'object' && test(o[k])) return o[k];
    layer = layer.map((o) => o?.data).filter((o) => o && typeof o === 'object');
  }
  return undefined;
}
export const digArray = (body, ...keys) => (Array.isArray(body) ? body : dig(body, [...keys, 'data'], Array.isArray) || []);
export const digToken = (body) => dig(body, ['next_page_token'], (v) => typeof v === 'string' && v) || '';
export const digObject = (body, key) => dig(body, [key], (v) => v && typeof v === 'object') || body?.data?.data || body?.data || {};

// Các tin khách gửi ở cuối hội thoại mà shop chưa trả lời. Bỏ qua tin hệ thống và ROBOT.
// Tin thật giữa khách và shop (kể cả bot), bỏ thông báo hệ thống. AI đọc TALK_MIN tin gần nhất loại này.
export const TALK_MIN = 15;
export const talk = (messages) => messages.filter((m) => m.visible && !isSystem(m) && ['BUYER', 'CUSTOMER_SERVICE', 'ROBOT'].includes(m.role));
// Tin mẫu tự gửi theo đơn hàng hoặc lời chào: không trả lời câu nào của khách
const TEMPLATE = [/how (may|can) (i|we) (help|assist) you/i, /^thank(s| you) for (getting in touch|contacting|reaching out|your order|confirming)/i, /we've shipped your order/i, /package is out for delivery/i, /has been marked as delivered/i, /^your order is taking longer than expected/i,
  /en qu[eé] (m[aá]s )?(te |le |os )?(puedo|podemos) ayudar/i, /^¡?gracias por (tu pedido|confirmar|contactar|comunicar)/i, /enviamos tu pedido/i, /paquete est[aá] (en reparto|en camino)/i];
// Các mẫu này TikCRM gửi dưới tên nhân viên, nên nhìn vai trò thì tưởng shop đã trả lời
const STAFF_TEMPLATE = [/^good news! your order for\b/i, /\b5[- ]star\b[\s\S]*\d ?%/i];
export const isAutoStaff = (m) => m.role === 'CUSTOMER_SERVICE' && m.type === 'TEXT' && STAFF_TEMPLATE.some((re) => re.test((m.text || '').trim()));
// Cuộc chat đã giao cho nhân viên thì bot im hẳn
const HANDED = /customer service agent inactivity|manual customer service/i, PASSED = /\b(agent|representative|human|team member|customer service|transfer|connect you)\b|\b(agente|asesor|representante)\b/i;
const handed = (m) => m.type === 'ALLOCATED_SERVICE' || (m.type === 'NOTIFICATION' && HANDED.test(m.text));
// Bot của TikCRM đã trả lời câu cuối của khách chưa? Không chắc thì coi là chưa, vì bỏ sót khách tệ hơn trả lời thừa.
// 'done' = trả lời rồi, 'wait' = bot còn có thể trả lời, '' = phần của app.
const isReal = (m) => !TEMPLATE.some((re) => re.test(m.text.trim())) && (m.text.match(/\?/g) || []).length < 2;
export const isBotAnswer = (m) => m.role === 'ROBOT' && m.type === 'TEXT' && m.visible && isReal(m) && !PASSED.test(m.text);
export function botState(messages) {
  const batch = unansweredBatch(messages), last = batch.at(-1);
  if (!last) return '';
  const after = messages.slice(messages.indexOf(last) + 1).filter((m) => m.role === 'ROBOT' && m.type === 'TEXT' && m.visible && m.time - last.time <= 90);
  const real = after.filter(isReal);
  if (real.some((m) => PASSED.test(m.text))) return '';
  if (real.length) return 'done'; // trả lời thật rồi mới chuyển nhân viên thì khách vẫn đã được trả lời
  return after.length || last.type === 'IMAGE' || messages.slice(messages.indexOf(batch[0]) + 1).some(handed) ? '' : 'wait';
}
export function unansweredBatch(messages) {
  const batch = [];
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i];
    if (!m.visible || isSystem(m) || m.role === 'ROBOT' || isAutoStaff(m)) continue;
    if (m.role !== 'BUYER') break;
    batch.unshift(m);
  }
  return batch;
}
