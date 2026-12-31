import { isDelivered } from './normalize.js';
// Luật cứng, chạy ngoài AI: AI có nói "ổn" thì tin dính luật vẫn phải qua người.
const INPUT = [
  [/\b(refund|money back|chargeback|dispute|return(s|ed|ing)?|exchange|reembolso|devol(ver|uci[oó]n)|cambio)\b/i, 'Hoàn tiền / đổi trả'],
  [/\b(cancel(l?ed|l?ing|lation)?|cancelar)\b/i, 'Hủy đơn'],
  [/(never|not|hasn'?t|haven'?t|didn'?t|did not|no)\s+(been\s+|be\s+|yet\s+|me\s+|he\s+|ha\s+|lo\s+)*(arriv|receiv|deliver|got|get|lleg|recib)|\b(missing|lost|stolen|perdido|robado)\b/i, 'Chưa nhận / mất hàng'],
  [/\b(damaged?|broken|defective|wrong (item|size|color|order)|torn|ripped|stain(ed)?|da[ñn]ado|roto|equivocado)\b/i, 'Hàng lỗi / sai hàng'],
  [/\b(lawyer|attorney|sue|lawsuit|bbb|scam(mer|med)?|fraud|police|fake|counterfeit|estafa|abogado|falso)\b/i, 'Khiếu nại nghiêm trọng'],
  [/\b(allerg\w*|rash|injur\w*|burn(s|ed|t)?|alergi\w*)\b/i, 'Liên quan sức khỏe'],
  [/\b(change|update|wrong|cambiar)\b.{0,30}\b(address|direcci[oó]n)\b/i, 'Đổi địa chỉ'],
  [/\b(real person|human|a person|are you (a )?(bot|ai|robot)|persona real|eres un bot)\b/i, 'Khách muốn gặp người thật'],
];
const OUTPUT = [
  [/https?:\/\/|www\.|\b[\w.+-]+@[\w-]+\.\w+/i, 'Bản nháp có link hoặc email'],
  [/\b(refund|compensat\w*|guarante\w*|replacement|coupon|discount|\d+\s?% off|reembols\w*|garantiz\w*|descuento)\b/i, 'Bản nháp có cam kết hoàn tiền / ưu đãi'],
  [/\b(only|just) \d+ (\w+ )?(left|remaining)\b|\b\d+ (\w+ )?(left )?in stock\b|\b(solo|s[oó]lo) quedan \d+/i, 'Bản nháp nói số lượng tồn kho'],
  [/\b(will|should) (arrive|be delivered|get there)\b|\bllegar[aá]\b/i, 'Bản nháp hứa thời gian giao'],
];

const hits = (rules, text) => rules.filter(([re]) => re.test(text)).map(([, why]) => why);

export function checkInput(batch) {
  const flags = hits(INPUT, batch.filter((m) => m.type === 'TEXT').map((m) => m.text).join('\n').replace(/[’‘]/g, "'"));
  if (batch.some((m) => !['TEXT', 'IMAGE', 'ORDER_CARD', 'PRODUCT_CARD', 'COUPON_CARD'].includes(m.type))) flags.push('Loại tin lạ, cần mở TikCRM để xem');
  return flags;
}

const MONEY = /\b(refund|return|reembols|devol)\w*/i, sentences = (s) => s.replace(/[’‘]/g, "'").match(/[^.!?]+[.!?]*/g) || [];
// Nói đã hoàn tiền xong trong khi TikCRM chưa ghi nhận. Đơn đã hủy có hoàn tiền riêng, không nằm trong dữ liệu này nên bỏ qua.
export const NOT_REFUNDED = 'Bản nháp nói đã hoàn tiền, nhưng TikCRM chưa ghi hoàn xong';
const PAID = /\brefund\w*\b[^.!?]{0,40}\b(issued|processed|completed?|sent|paid|went through|gone through|on (its|the) way)\b|\b(issued|processed|completed|sent|paid)\b[^.!?]{0,25}\brefund|\b(been|were|was|got|already|have|we) refunded\b|\breembols(o|ado|amos)\b[^.!?]{0,40}\b(procesado|emitido|completado|enviado|realizado)\b|\b(hemos|ha sido|fue) reembolsado\b/i;
const NOT_YET = /n't\b|\b(not|no|once|after|until|when|if|before|being|will|yet|cuando|aún|todavía|hasta|si)\b/i;
export function checkRefunded(reply, orders) {
  if ((orders || []).some((o) => o.cancelledAt || o.returns?.some((r) => r.status === 'RETURN_OR_REFUND_REQUEST_COMPLETE' || r.status === 'REPLACEMENT_REQUEST_REFUND_SUCCESS'))) return [];
  return sentences(reply).some((s) => PAID.test(s) && !NOT_YET.test(s)) ? [NOT_REFUNDED] : [];
}

// Mọi đơn của khách đều đã giao mà câu trả lời lại nói đang giao, hoặc xin lỗi vì hàng chưa tới / tới muộn
export const NOT_LATE = 'Bản nháp nói đơn chưa tới, nhưng đơn đã giao';
const LATE = [
  /\b(on (its|the|their) way|in transit|out for delivery|still (being )?(shipp|deliver)\w*|en camino|en tr[aá]nsito)\b/i,
  /\b(sorry|apolog\w*)\b[^.!?]{0,70}(\b(waiting|delay\w*|late|taking)\b|\bthe wait\b|(n't|\bnot|\bnever)( \w+){0,2} (arriv|receiv|deliver|reach|come|got|show)\w*)/i,
  /(lo siento|perd[oó]n|disculp\w*|lament\w*)[^.!?]{0,70}(demora|retraso|la espera|tard(e|ado|anza)|no (te |le |lo |la )?(ha|has|haya|hayas) (llegado|recibido))/i,
];
export function checkDelivered(reply, orders) {
  const live = (orders || []).filter((o) => !o.cancelledAt), text = sentences(reply).filter((s) => !MONEY.test(s)).join(' '); // "xin lỗi vì hoàn tiền lâu" không phải nói về đơn
  return live.length && live.every(isDelivered) && LATE.some((re) => re.test(text)) ? [NOT_LATE] : [];
}

// Bỏ lý do trùng. Luật đã nêu việc cần làm (hoàn tiền, hàng lỗi...) thì câu AI tự giải thích chỉ lặp lại ý đó.
const TOPICS = new Set(INPUT.map(([, why]) => why));
export function tidy(flags) {
  const list = [...new Set(flags.map((f) => f.trim().replace(/\.$/, '')))].filter(Boolean);
  return list.some((f) => TOPICS.has(f)) ? list.filter((f) => TOPICS.has(f) || /^(Bản nháp|Khách gửi ảnh|Loại tin lạ|Tin đã quá|Đã tự gửi)/.test(f)) : list;
}

// Ngày viết bằng chữ (Dec 29, 29 de diciembre) phải có trong đơn hoặc đoạn chat; hôm nay thì được
const MONTHS = [/^(jan|ene)/, /^feb/, /^mar/, /^(apr|abr)/, /^may/, /^jun/, /^jul/, /^(aug|ago)/, /^sep/, /^oct/, /^nov/, /^(dec|dic)/];
const MONTH = '(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?|enero|febrero|marzo|abril|mayo|junio|julio|agosto|septiembre|octubre|noviembre|diciembre)';
const DATES = [new RegExp(`\\b${MONTH}\\.? (\\d{1,2})(?!\\d)`, 'gi'), new RegExp(`(?<!\\d)(\\d{1,2}) (?:de |of )?${MONTH}\\b`, 'gi')];
function datesIn(text) {
  const out = new Set(), add = (m, d) => out.add(`${String(MONTHS.findIndex((re) => re.test(m.toLowerCase())) + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`);
  for (const m of text.matchAll(DATES[0])) add(m[1], m[2]); for (const m of text.matchAll(DATES[1])) add(m[2], m[1]);
  return out;
}
function wrongDate(reply, contextText) {
  const said = datesIn(reply); if (!said.size) return false;
  const known = datesIn(contextText), today = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Los_Angeles' }).slice(5);
  return [...said].some((d) => d !== today && !known.has(d) && !contextText.includes(`-${d}`));
}

export function checkOutput(reply, contextText) {
  const flags = hits(OUTPUT, reply);
  if ((reply.match(/\d{9,}/g) || []).some((n) => !contextText.includes(n))) flags.push('Bản nháp có mã số không khớp dữ liệu');
  if ((reply.match(/\d+\.\d+/g) || []).some((n) => !contextText.includes(n))) flags.push('Bản nháp có số đo hoặc giá không khớp dữ liệu');
  if (/(^|\D)(\+?1[ .-]?)?\(?\d{3}\)?[ .-]{1,2}\d{3}[ .-]\d{4}(?!\d)|\+\d{10,}/.test(reply)) flags.push('Bản nháp có số điện thoại');
  if (wrongDate(reply, contextText)) flags.push('Bản nháp có ngày không khớp dữ liệu');
  if (reply.length > 2000) flags.push('Bản nháp dài quá 2000 ký tự');
  return flags;
}
