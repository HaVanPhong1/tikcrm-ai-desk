// Bảng size dạng ảnh -> số đo dạng chữ. AI đọc ảnh, phần này kiểm tra lại trước khi cho dùng.
const text = (v, n = 40) => String(v ?? '').replace(/[<>]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, n);
const num = (v) => { const m = /\d+([.,]\d+)?/.exec(v); return m ? Number(m[0].replace(',', '.')) : null; };

// Khách đang hỏi về size, độ vừa hoặc cho số đo (Anh, Tây Ban Nha, Bồ Đào Nha, Pháp)
const ASK = /\b(siz(e|es|ing)|fits?|fitted|fitting|measure\w*|bust|chest|waist|hips?|inch(es)?|cm|lbs?|pounds|kg|tall|petite|runs? (small|large|big)|too (small|big|tight|loose|short|long)|(x{0,3}s|m|x{0,4}l|small|medium|large) or (x{0,3}s|m|x{0,4}l|small|medium|large)|tallas?|medidas?|cintura|caderas?|pecho|busto|tamanho|quadril|taille|mesures?|poitrine|hanches)\b|\b\d{2}[a-h]{1,3}\b|\b\d['’]\s?\d/i;
export const asksSize = (messages) => messages.some((m) => m.role === 'BUYER' && m.type === 'TEXT' && ASK.test(m.text));

// Ảnh bảng size của sản phẩm. key: nhiều sản phẩm dùng chung một ảnh thì chỉ đọc một lần.
export function chartImage(p) {
  const i = p?.size_chart?.image, url = i?.urls?.[0] || i?.thumb_urls?.[0] || i?.url;
  return url ? { url: String(url), key: text(i.uri || String(url).split('?')[0], 200) } : null;
}

// Đưa về một dạng, bỏ dòng và cột hỏng. null = không phải bảng size.
export function normChart(o) {
  if (!o || !Array.isArray(o.columns) || !Array.isArray(o.rows)) return null;
  const columns = o.columns.slice(0, 12).map((c) => text(c)), keep = columns.map((c, i) => (c && !/^size$/i.test(c) ? i : -1)).filter((i) => i >= 0);
  const rows = o.rows.slice(0, 20).map((r) => ({ size: text(r?.size, 20), values: keep.map((i) => text(r?.values?.[i], 20)) })).filter((r) => r.size && r.values.some(Boolean));
  if (!rows.length || !keep.length || !rows.some((r) => r.values.some((v) => num(v) !== null))) return null;
  const cols = keep.map((i) => columns[i]), unit = /cm|centi/i.test(o.unit) ? 'cm' : /in/i.test(o.unit) ? 'inch' : '';
  // Có chiều dài, tay áo... thì là số đo của món đồ, không phải của người mặc
  const on = ['garment', 'body'].includes(o.measured_on) ? o.measured_on : cols.some((c) => /length|cuff|sleeve|shoulder|hem\b/i.test(c)) ? 'garment' : 'unknown';
  return { unit, on, stretch: text(o.stretch), columns: cols, rows };
}

// Số đo phải tăng dần (hoặc giảm dần) theo size. Sai thứ tự thường là đọc nhầm một con số.
export function chartProblem(c) {
  if (!c.unit) return 'không thấy đơn vị đo';
  if (new Set(c.rows.map((r) => r.size.toLowerCase())).size !== c.rows.length) return 'có hai dòng cùng một size';
  for (let i = 0; i < c.columns.length; i++) {
    const v = c.rows.map((r) => num(r.values[i])).filter((n) => n !== null), up = v.at(-1) >= v[0];
    if (v.some((n, k) => k && (up ? n < v[k - 1] : n > v[k - 1]))) return `cột ${c.columns[i]} không tăng đều theo size`;
  }
  return '';
}
const flat = (c) => c.unit + '|' + c.rows.map((r) => `${r.size}:${r.values.map((v) => num(v) ?? v).join(',')}`).join('|').toLowerCase();
export const sameChart = (a, b) => !!a && !!b && a.columns.length === b.columns.length && flat(a) === flat(b);

// Dạng chữ cho AI soạn trả lời
export const chartFacts = (c) => ({
  measured_on: { garment: 'the garment itself, laid flat or around. NOT the body', body: 'the body of the wearer', unknown: 'not stated, treat as the garment itself' }[c.on],
  unit: c.unit, stretch_on_chart: c.stretch || undefined,
  sizes: c.rows.map((r) => `${r.size}: ${c.columns.map((k, i) => r.values[i] && `${k} ${r.values[i]}`).filter(Boolean).join(', ')}`),
});

// ---- Khách đang hỏi món nào ----
const FRESH = 3 * 86400; // thẻ hay câu nói cũ hơn 3 ngày không còn chắc là đang nói món đó
const MINE = /\b(my (order|dress|top|skirt|pants|blouse|item)|i('ve| have)? (just |already )?(ordered|bought|purchased|received|got)|exchange|arrived|mi pedido|compr[eé]|ped[ií]|recib[ií])\b/i;
const COLORS = new Set('black white red blue green pink purple yellow orange brown beige grey gray navy burgundy khaki cream ivory gold silver apricot negro blanco rojo azul verde rosa morado amarillo marron'.split(' '));
// Chữ có trong tên của hầu hết sản phẩm hoặc hay gặp trong câu hỏi, không dùng để đoán món
const COMMON = new Set('women woman womens ladies lady girl girls men size sizes fit fits the and for with from this that these those one ones what which would should have need want wear long short small medium large plus true your you are can does will get got look looks very much like new fashion style casual elegant party wedding summer winter spring fall autumn day night work daily best comfortable soft sexy cute please thanks thank waist bust chest hip hips length inch inches tall petite weigh order ordered bought color colour'.split(' '));
const words = (s) => new Set((String(s || '').toLowerCase().match(/\p{L}{3,}/gu) || []).map((w) => (w.length > 4 && !w.endsWith('ss') ? w.replace(/s$/, '') : w)).filter((w) => !COMMON.has(w)));

function named(said, items) { // món duy nhất có từ mà các món khác không có, và không trái màu khách nói
  const mine = words(said), names = items.map((p) => words([p.title, ...p.variants.map((v) => v.name)].join(' ')));
  const colors = [...mine].filter((w) => COLORS.has(w));
  const hit = items.filter((p, i) => (!colors.length || colors.some((w) => names[i].has(w))) && [...mine].some((w) => names[i].has(w) && (items.length === 1 ? !COLORS.has(w) : names.every((n, k) => k === i || !n.has(w)))));
  return hit.length === 1 ? hit[0].product_id : '';
}
// ask = tin chưa trả lời, recent = tin gần đây (cũ trước), items = sản phẩm đã tải. Trả về ID, hoặc '' khi không chắc.
export function askedProduct({ ask, recent, items, orders }) {
  const has = (id) => items.some((p) => p.product_id === id), last = ask.at(-1)?.time || 0;
  const bought = [...new Set((orders || []).flatMap((o) => o.items.map((i) => i.productId)))].filter(Boolean);
  const inCard = (m) => (m.type === 'PRODUCT_CARD' ? [String(m.content.product_id || '')] : m.type === 'ORDER_CARD' ? [...new Set((orders || []).filter((o) => o.id === String(m.content.order_id)).flatMap((o) => o.items.map((i) => i.productId)))] : []);
  const newCards = new Set(ask.flatMap(inCard)); let pool = items;
  for (const m of [...recent].reverse()) {
    if (last - m.time > FRESH) break;
    if (m.type === 'TEXT' && m.role === 'BUYER') {
      const id = named(m.text, pool); if (id) return id;
      if (MINE.test(m.text) && pool === items) { if (bought.length === 1) return has(bought[0]) ? bought[0] : ''; pool = items.filter((p) => bought.includes(p.product_id)); }
    } else if (/^(PRODUCT|ORDER)_CARD$/.test(m.type)) {
      if (newCards.size > 1) continue; // khách gửi nhiều thẻ một lúc: chỉ câu chữ mới phân biệt được
      const ids = inCard(m); if (ids.length === 1 && pool.some((p) => p.product_id === ids[0])) return ids[0];
      if (pool === items) return ''; // thẻ mới nhất là món không tải được, hoặc đơn có nhiều món
    }
  }
  return '';
}

// Ảnh có phải bảng size của món này không: phải có ít nhất một nửa số size đang bán
const key = (s) => text(s, 20).toLowerCase().replace(/\s|\(.*?\)/g, '').replace(/^us/, '').replace(/^(\d)xl?$/, (_, n) => (n === '1' ? 'xl' : `${'x'.repeat(n)}l`)).replace(/^small$/, 's').replace(/^medium$/, 'm').replace(/^large$/, 'l');
export function chartFits(c, p) {
  const sold = new Set((p?.skus || []).flatMap((s) => (s.sales_attributes?.length ? s.sales_attributes.map((a) => a.value_name) : String(s.sku_name || '').split(','))).map(key).filter((k) => /^(x{0,4}[sl]|m|\d{1,2})$/.test(k)));
  if (!sold.size) return true; // món một size hoặc đặt tên khác: không so được
  const us = c.columns.findIndex((k) => /^us\b/i.test(k)), read = new Set(c.rows.flatMap((r) => [key(r.size), ...(us < 0 ? [] : r.values[us].split(/[/-]/).map(key))]));
  return [...sold].filter((k) => read.has(k)).length * 2 >= sold.size;
}
