import { chartFacts } from './sizes.js';
// Đổi sản phẩm TikTok thành đoạn chữ cho ô kiến thức. Lấy nguyên thông tin trên trang sản phẩm, không qua AI.
const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
const clean = (s) => String(s || '').replace(/[<>]/g, ' ').replace(/\s+/g, ' ').trim();
const cut = (s, n) => (s.length <= n ? s : `${s.slice(0, s.lastIndexOf(' ', n) > n / 2 ? s.lastIndexOf(' ', n) : n)}…`);
// Giấy tờ hoặc câu hỏi nguồn gốc: AI luôn phải chuyển người, nên không đưa vào
const SKIP = /prop(osition)?\.? ?65|dangerous|hazard|country of origin|manufacturer|responsible|warranty/i;

// Tiêu đề trong mô tả (Why you'll love it, Size guide...) không có thông tin nên bỏ
const htmlText = (html) => String(html || '').replace(/<(script|style|h[1-6])[\s\S]*?<\/\1>/gi, ' ').replace(/<br\s*\/?>|<\/(p|li|h\d|div|tr)>/gi, '\n').replace(/<[^>]*>/g, '')
  .replace(/&(#\d+|#x[\da-f]+|\w+);/gi, (m, e) => { if (e[0] !== '#') return ENT[e.toLowerCase()] ?? ' '; const n = e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : Number(e.slice(1)); return n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : ' '; })
  .split('\n').map((l) => clean(l).replace(/^[•\-–*·]\s*/, '')).filter(Boolean).join(' | ');

const attrsOf = (p) => (p.product_attributes || []).filter((a) => a?.name && !SKIP.test(a.name)).map((a) => [clean(a.name), (a.values || []).map((v) => clean(v.name)).filter(Boolean).join(', ')]).filter((a) => a[1]);

// Thông tin một sản phẩm cho AI. Tồn kho chỉ ghi còn hay hết: shop thường đặt sẵn một con số (20) nên số lượng không đáng tin.
export function productFacts(p, chart) {
  const groups = new Map();
  for (const s of p?.skus || []) {
    const names = s.sales_attributes?.length ? s.sales_attributes.map((a) => clean(a.value_name)) : clean(s.sku_name).split(/,\s*/);
    const size = names.pop() || 'One option', group = names.join(', '), g = groups.get(group) || { in_stock: [], sold_out: [], stock_unknown: [], prices: [] };
    const qty = Array.isArray(s.inventory) && s.inventory.length ? s.inventory.reduce((n, i) => n + (Number(i?.quantity) || 0), 0) : null;
    g[qty === null ? 'stock_unknown' : qty > 0 ? 'in_stock' : 'sold_out'].push(size);
    const price = Number(s.price?.sale_price || s.sale_price); if (price) g.prices.push(price);
    groups.set(group, g);
  }
  const list = (a) => (a.length ? a.join(', ') : undefined), off = p?.product_status || p?.status;
  const gone = !!off && !/^(ACTIVATE|ACTIVE|LIVE)$/i.test(off); // shop đã gỡ hoặc TikTok khóa: không nói còn hàng nữa
  return {
    title: clean(p?.title), category: clean(p?.category_chains?.at(-1)?.local_name) || undefined,
    not_on_sale_now: gone || undefined,
    options: [...groups].slice(0, 40).map(([name, g]) => { const lo = Math.min(...g.prices), hi = Math.max(...g.prices);
      return { option: name || undefined, price: !g.prices.length ? undefined : lo === hi ? String(lo) : `${lo} to ${hi}`, ...(gone ? { sizes: list([...g.in_stock, ...g.sold_out, ...g.stock_unknown]) } : { in_stock: list(g.in_stock), sold_out: list(g.sold_out), stock_unknown: list(g.stock_unknown) }) }; }),
    details: cut(attrsOf(p || {}).map((a) => a.join(': ')).join('; '), 700) || undefined,
    description: cut(htmlText(p?.description), 1200) || undefined,
    size_chart: chart ? chartFacts(chart) : p?.size_chart?.image ? 'a picture on the product page, its measurements are not included here' : undefined,
  };
}

export function describeProduct(p) {
  const title = clean(p?.title);
  if (!title) return null;
  const opts = new Map(), add = (k, v) => { if (v) opts.set(k, (opts.get(k) || new Set()).add(v)); };
  for (const s of p.skus || []) if (s.sales_attributes?.length) for (const a of s.sales_attributes) add(clean(a.name) || 'Option', clean(a.value_name)); else add('Options', clean(s.sku_name));
  const attrs = attrsOf(p);
  const lines = [`- ${title}`, ['Category', clean(p.category_chains?.at(-1)?.local_name)], ...[...opts].map(([k, v]) => [k, cut([...v].join(', '), 300)]),
    ['Details', cut(attrs.map((a) => a.join(': ')).join('; '), 500)], ['Description', cut(htmlText(p.description), 500)]];
  return { title, text: lines.map((l) => (typeof l === 'string' ? l : l[1] && `  ${l[0]}: ${l[1]}`)).filter(Boolean).join('\n'), sizeImage: !!p.size_chart?.image };
}
