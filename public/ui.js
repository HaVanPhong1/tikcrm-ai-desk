// Phần phủ trên giao diện: tooltip, danh sách xổ, hướng dẫn. Không đụng tới dữ liệu; lỗi ở đây không làm hỏng app.
const $ = (id) => document.getElementById(id);
const h = (tag, props = {}, ...kids) => { const e = Object.assign(document.createElement(tag), props); e.append(...kids.filter(Boolean)); return e; };
const svg = (cls, body, box) => { const t = document.createElement('template'); t.innerHTML = `<svg class="${cls}" viewBox="${box}" aria-hidden="true">${body}</svg>`; return t.content.firstChild; };
const still = matchMedia('(prefers-reduced-motion: reduce)');
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
// Lớp nổi phải nằm trong cửa sổ đang mở, nếu không trình duyệt sẽ khóa nó
const layer = (pop, el) => { const host = el.closest('dialog') || document.body; if (pop.parentNode !== host) { if (pop.matches(':popover-open')) pop.hidePopover(); host.append(pop); } if (!pop.matches(':popover-open')) pop.showPopover(); };

/* Lucian UX/UI Prompt #437 · MIT License (c) 2026 Seokwoooo · https://lucianlabs.dev/uxui-prompt/#437
   Một tooltip dùng chung cho mọi phần tử có title. Đi sang nút bên cạnh thì tooltip trượt theo, không chờ lại. */
function tips() {
  const label = h('span', { className: 'u437-tl' }), keys = h('kbd'), arrow = h('i', { className: 'u437-ar' });
  const tip = h('div', { className: 'u437-tip', id: 'tip', popover: 'manual' }, h('div', { className: 'u437-in' }, label, keys, arrow)); tip.setAttribute('role', 'tooltip'); document.body.append(tip);
  let cur = null, over = null, openT = 0, closeT = 0, offT = 0, watch = 0, lastClose = 0, muted = null, spot = '';
  const find = (t) => t?.closest?.('[title],[data-tip],.iconBtn[aria-label]');
  const text = (el) => { const t = el.getAttribute('title'); if (t !== null) { el.dataset.tip = t; el.removeAttribute('title'); } return el.dataset.tip || (el.matches('.iconBtn') ? el.getAttribute('aria-label') : ''); };
  function place() {
    const b = cur.getBoundingClientRect(), w = tip.offsetWidth, t = tip.offsetHeight, cx = b.left + b.width / 2, x = clamp(cx - w / 2, 8, Math.max(8, innerWidth - 8 - w)), down = b.top - t - 10 < 8;
    tip.classList.toggle('is-down', down);
    tip.style.setProperty('--x', `${x.toFixed(1)}px`); tip.style.setProperty('--y', `${(down ? b.bottom + 10 : b.top - t - 10).toFixed(1)}px`); tip.style.setProperty('--ax', `${clamp(cx - x, 12, w - 12).toFixed(1)}px`);
    spot = `${b.left},${b.top}`;
  }
  function show(el, glide) {
    const t = text(el); if (!t || !el.isConnected) return;
    clearTimeout(offT); clearInterval(watch); cur?.removeAttribute('aria-describedby'); cur = el;
    label.textContent = t; keys.replaceChildren(...(el.dataset.key || '').split(' ').filter(Boolean).map((k) => h('span', { textContent: k }))); keys.hidden = !el.dataset.key;
    layer(tip, el); tip.classList.toggle('is-glide', glide); place(); if (!glide) void tip.offsetWidth; tip.classList.add('is-on');
    if (el.dataset.tip) el.setAttribute('aria-describedby', 'tip');
    // Danh sách hội thoại vẽ lại liên tục: phần tử biến mất hoặc dời chỗ thì tắt tooltip
    watch = setInterval(() => { const b = cur?.isConnected && cur.getBoundingClientRect(); if (!b || `${b.left},${b.top}` !== spot) hide(); }, 150);
  }
  function hide() {
    clearTimeout(openT); clearInterval(watch); if (!cur) return;
    cur.removeAttribute('aria-describedby'); cur = null; lastClose = Date.now(); tip.classList.remove('is-on');
    clearTimeout(offT); offT = setTimeout(() => { if (!cur && tip.matches(':popover-open')) tip.hidePopover(); }, 200);
  }
  function want(el) {
    clearTimeout(closeT); if (el === muted || el === cur) return; clearTimeout(openT);
    if (!text(el)) return hide();
    if (cur || Date.now() - lastClose < 300) show(el, !!cur); else openT = setTimeout(() => show(el, false), 400);
  }
  const leave = () => { clearTimeout(openT); clearTimeout(closeT); closeT = setTimeout(hide, 100); };
  document.addEventListener('pointerover', (e) => { if (e.pointerType === 'touch') return; const el = find(e.target); if (el === over) return; over = el; if (el !== muted) muted = null; if (el) want(el); else leave(); });
  document.documentElement.addEventListener('pointerleave', () => { over = null; leave(); });
  document.addEventListener('focusin', (e) => { const el = find(e.target); if (el && e.target.matches(':focus-visible') && !e.target.matches('input,textarea')) want(el); });
  document.addEventListener('focusout', leave);
  document.addEventListener('pointerdown', (e) => { muted = find(e.target); hide(); }, true);
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && cur) { muted = cur; hide(); } }, true);
}

/* Lucian UX/UI Prompt #031 · MIT License (c) 2026 Seokwoooo · https://lucianlabs.dev/uxui-prompt/#031 (danh sách, thanh sáng trượt, dấu chọn)
   Lucian UX/UI Prompt #430 · MIT License (c) 2026 Seokwoooo · https://lucianlabs.dev/uxui-prompt/#430 (ô tìm)
   Thay bảng xổ của trình duyệt cho mọi <select>. Thẻ select giữ nguyên nên phần còn lại của app không phải đổi.
   Màn cảm ứng vẫn dùng bảng chọn của điện thoại. */
function selects() {
  const q = h('input', { className: 'u430-q', type: 'text', placeholder: 'Tìm', autocomplete: 'off', spellcheck: false }), box = h('label', { className: 'u430-s' }, svg('', '<circle cx="11" cy="11" r="6.5"/><path d="m20 20-4.2-4.2"/>', '0 0 24 24'), q);
  const hl = h('div', { className: 'u031-hl' }), list = h('div', { className: 'u031-in', id: 'ddList', tabIndex: -1 }), pop = h('div', { className: 'u031-list', popover: 'manual' }, box, list); document.body.append(pop);
  list.setAttribute('role', 'listbox'); q.setAttribute('role', 'combobox'); q.setAttribute('aria-controls', 'ddList'); q.setAttribute('aria-expanded', 'true'); q.setAttribute('aria-autocomplete', 'list');
  let sel = null, rows = [], act = -1, offT = 0, typed = '', typeT = 0, touch = false;
  const plain = (s) => s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/g, 'd');
  function mark(i, scroll) {
    act = i; const r = rows[i]; hl.hidden = !r; rows.forEach((x, k) => x.classList.toggle('is-act', k === i));
    for (const e of [q, list]) if (r) e.setAttribute('aria-activedescendant', r.id); else e.removeAttribute('aria-activedescendant');
    if (!r) return; hl.style.setProperty('--y', `${r.offsetTop}px`); hl.style.height = `${r.offsetHeight}px`; if (scroll) r.scrollIntoView({ block: 'nearest' });
  }
  function fill() {
    const t = plain(q.value.trim()), out = [hl]; rows = [];
    const add = (o) => {
      const at = plain(o.text).indexOf(t); if (t && (at < 0 || !o.value)) return null;
      const name = h('span', { className: 'u031-t' }); if (t && plain(o.text).length === o.text.length) name.append(o.text.slice(0, at), h('mark', { textContent: o.text.slice(at, at + t.length) }), o.text.slice(at + t.length)); else name.textContent = o.text;
      const r = h('div', { className: 'u031-o', id: `dd${rows.length}` }, name, svg('u031-ck', '<path d="M4 9.5l3.5 3.5L14 6"/>', '0 0 18 18')); r.setAttribute('role', 'option'); r.setAttribute('aria-selected', o.value === sel.value); r.dataset.v = o.value; rows.push(r); return r;
    };
    for (const n of sel.children) if (n.tagName === 'OPTGROUP') { const got = [...n.children].map(add).filter(Boolean); if (got.length) out.push(h('div', { className: 'u031-g', textContent: n.label }), ...got); } else { const r = add(n); if (r) out.push(r); }
    if (!rows.length) out.push(h('div', { className: 'u430-no', textContent: 'Không tìm thấy' })); list.replaceChildren(...out);
    hl.style.transition = 'none'; mark(t ? (rows.length ? 0 : -1) : rows.findIndex((r) => r.getAttribute('aria-selected') === 'true'), true); void hl.offsetWidth; hl.style.transition = '';
  }
  function place() {
    const b = sel.getBoundingClientRect(), w = clamp(b.width, 210, innerWidth - 16), below = innerHeight - b.bottom - 16, above = b.top - 16, up = below < 260 && above > below;
    pop.style.width = `${w}px`; pop.style.maxHeight = `${Math.min(360, up ? above : below)}px`; pop.classList.toggle('is-up', up);
    pop.style.left = `${clamp(b.left, 8, innerWidth - 8 - w)}px`; pop.style.top = up ? 'auto' : `${b.bottom + 8}px`; pop.style.bottom = up ? `${innerHeight - b.top + 8}px` : 'auto';
  }
  function open(el) {
    if (sel) close(); sel = el; clearTimeout(offT); q.value = ''; box.hidden = el.options.length <= 8;
    const name = el.getAttribute('aria-label') || el.labels?.[0]?.firstChild?.textContent || 'Chọn'; list.setAttribute('aria-label', name); q.setAttribute('aria-label', `Tìm trong ${name}`);
    layer(pop, el); place(); fill(); el.classList.add('is-dd'); void pop.offsetWidth; pop.classList.add('is-open'); (box.hidden ? list : q).focus({ preventScroll: true });
  }
  function close(back) {
    if (!sel) return; const el = sel; sel = null; el.classList.remove('is-dd'); pop.classList.remove('is-open'); if (back && el.isConnected) el.focus({ preventScroll: true });
    clearTimeout(offT); offT = setTimeout(() => { if (!sel && pop.matches(':popover-open')) pop.hidePopover(); }, 200);
  }
  function choose(r) { const el = sel, v = r?.dataset.v; if (!r) return; close(true); if (!el.isConnected || el.disabled || el.value === v || ![...el.options].some((o) => o.value === v)) return; el.value = v; el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })); }

  document.addEventListener('pointerdown', (e) => { touch = e.pointerType === 'touch'; if (sel && !pop.contains(e.target) && e.target !== sel) close(); }, true);
  document.addEventListener('mousedown', (e) => { const el = e.target.closest?.('select'); if (!el || touch || e.button) return; e.preventDefault(); if (sel === el) close(true); else if (!el.disabled) open(el); });
  document.addEventListener('keydown', (e) => {
    if (e.target.tagName === 'SELECT' && !e.target.disabled && ['Enter', ' ', 'ArrowDown', 'ArrowUp', 'F4'].includes(e.key)) { e.preventDefault(); return open(e.target); }
    if (!sel || !pop.contains(e.target)) return;
    const n = rows.length, to = { ArrowDown: act + 1, ArrowUp: act < 0 ? n - 1 : act - 1, PageDown: Math.min(n - 1, act + 8), PageUp: Math.max(0, act - 8), ...(box.hidden && { Home: 0, End: n - 1 }) }[e.key];
    if (to !== undefined) { e.preventDefault(); if (n) mark((to + n) % n, true); }
    else if (e.key === 'Enter' || (e.key === ' ' && box.hidden)) { e.preventDefault(); choose(rows[act]); }
    else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(true); }
    else if (e.key === 'Tab') { e.preventDefault(); close(true); }
    else if (box.hidden && e.key.length === 1) { typed += plain(e.key); clearTimeout(typeT); typeT = setTimeout(() => { typed = ''; }, 600); const i = rows.findIndex((r) => plain(r.textContent).startsWith(typed)); if (i >= 0) mark(i, true); }
  }, true);
  q.oninput = fill;
  pop.addEventListener('mousedown', (e) => { if (e.target !== q) e.preventDefault(); });
  list.addEventListener('pointermove', (e) => { const i = rows.indexOf(e.target.closest('.u031-o')); if (i >= 0 && i !== act) mark(i); });
  list.addEventListener('click', (e) => { const r = e.target.closest('.u031-o'); if (r) choose(r); });
  pop.addEventListener('focusout', (e) => { if (sel && e.relatedTarget && !pop.contains(e.relatedTarget)) close(); });
  addEventListener('resize', () => close()); addEventListener('blur', () => close()); addEventListener('scroll', (e) => { if (sel && !pop.contains(e.target)) close(); }, true);
}

/* Lucian UX/UI Prompt #197 · MIT License (c) 2026 Seokwoooo · https://lucianlabs.dev/uxui-prompt/#197
   Đi một vòng màn hình thật. Trong lúc xem, các nút của app bị khóa nên không gửi nhầm gì cho khách. */
const STEPS = [
  ['#tabs', 'Việc cần làm', 'Cần làm: mọi khách đang chờ. Chờ duyệt: AI đã soạn xong nháp. Cần người: việc bạn phải tự quyết, như hoàn tiền.'],
  ['#shop', 'Lọc theo shop', 'Chọn một shop để chỉ xem khách của shop đó. Danh sách có ô tìm tên shop.'],
  ['#cMode', 'AI làm gì ở shop này', 'Tắt: AI không soạn. Chờ duyệt: AI soạn nháp, bạn bấm gửi. Tự gửi: AI trả lời thẳng khách ở những bước bạn để AI tự làm, trừ tin có ảnh.', 'chat'],
  ['.u028-box', 'Duyệt và gửi', 'Nháp của AI nằm ở đây, sửa được trước khi gửi. Gõ ý bằng tiếng Việt thì AI viết lại bằng ngôn ngữ của khách.', 'chat'],
  ['.u433-sw-row', 'Đọc bằng tiếng Việt', 'Bật để dịch cả đoạn chat. Muốn dịch một tin thì bấm chuột phải vào tin đó.', 'chat'],
  ['#infoBtn', 'Đơn hàng của khách', 'Xem trạng thái đơn, mã vận đơn và sản phẩm khách đã mua.', 'chat'],
  ['#care', 'Khách đang ở bước nào', 'Hạn trả lời, ca sự cố và nút Tôi xử lý khách này để AI ngừng với riêng khách đó.', 'chat'],
  ['#openToday', 'Việc hôm nay', 'Khách sắp quá 24 giờ và các ca sự cố chưa xong, việc gấp nằm trên cùng.'],
  ['#pause', 'Dừng AI', 'Dừng AI ở mọi shop ngay lập tức. Tin mới vẫn hiện và bạn vẫn trả lời tay được.'],
  ['#openLog', 'Nhật ký', 'Xem AI và bạn đã gửi gì, lúc nào, và shop nào đang lỗi.'],
  ['#openSettings', 'Cài đặt', 'Nối AI, nhập kiến thức cho AI, chọn chế độ từng shop và đổi tài khoản TikCRM.'],
  ['#helpBtn', 'Xem lại hướng dẫn', 'Bấm vào đây bất cứ lúc nào.'],
];
function tour(app) {
  const root = h('div', { className: 'u197', hidden: true }), ov = svg('u197-ov', '<path fill-rule="evenodd"/>', '0 0 1 1'), ring = h('i', { className: 'u197-ring' });
  const small = h('small'), title = h('b'), text = h('p'), ct = h('div', { className: 'ct' }, small, title, text), dots = h('span', { className: 'u197-dots' });
  const nx = h('button', { className: 'u197-nx', type: 'button' }), pv = h('button', { className: 'u197-pv', type: 'button', textContent: 'Quay lại' }), x = h('button', { className: 'u197-x', type: 'button', textContent: 'Bỏ qua' });
  const tip = h('div', { className: 'u197-tip' }, x, ct, h('div', { className: 'u197-tf' }, dots, pv, nx)); tip.setAttribute('role', 'dialog'); tip.setAttribute('aria-label', 'Hướng dẫn dùng app'); root.append(ov, ring, tip); document.body.append(root);
  let steps = [], cur = -1, hole = null, anim = 0, watch = 0, seen = '', opened = false, back = null;
  const narrow = matchMedia('(max-width:820px)'), rest = () => [...document.body.children].filter((e) => e !== root && !['SCRIPT', 'DIALOG'].includes(e.tagName));
  const rect = (el) => { const r = el.getBoundingClientRect(), p = 6; return { x: r.left - p, y: r.top - p, w: r.width + p * 2, h: r.height + p * 2 }; };
  function paint(k) {
    const r = Math.min(14, k.h / 2, k.w / 2), { x: a, y: b, w, h: t } = k; ov.setAttribute('viewBox', `0 0 ${innerWidth} ${innerHeight}`);
    ov.firstChild.setAttribute('d', `M0 0H${innerWidth}V${innerHeight}H0Z M${a + r} ${b}H${a + w - r}Q${a + w} ${b} ${a + w} ${b + r}V${b + t - r}Q${a + w} ${b + t} ${a + w - r} ${b + t}H${a + r}Q${a} ${b + t} ${a} ${b + t - r}V${b + r}Q${a} ${b} ${a + r} ${b}Z`);
    ring.style.transform = `translate(${a.toFixed(1)}px,${b.toFixed(1)}px)`; ring.style.width = `${w.toFixed(1)}px`; ring.style.height = `${t.toFixed(1)}px`; ring.style.borderRadius = `${Math.min(14, t / 2)}px`;
  }
  function moveHole(to) {
    cancelAnimationFrame(anim); const from = hole || { x: to.x + to.w / 2, y: to.y + to.h / 2, w: 0, h: 0 }, t0 = performance.now();
    (function f(now) {
      const k = still.matches ? 1 : clamp((now - t0) / 520, 0, 1), c = 1.4, e = 1 + (c + 1) * (k - 1) ** 3 + c * (k - 1) ** 2, mid = (n) => from[n] + (to[n] - from[n]) * e;
      hole = { x: mid('x'), y: mid('y'), w: Math.max(0, mid('w')), h: Math.max(0, mid('h')) }; paint(hole); if (k < 1) anim = requestAnimationFrame(f);
    })(t0);
  }
  function placeTip(t) {
    const w = tip.offsetWidth, th = tip.offsetHeight, down = t.y + t.h + 12 + th <= innerHeight - 8, left = clamp(t.x + t.w / 2 - w / 2, 10, innerWidth - w - 10);
    tip.classList.toggle('dn', down); tip.classList.toggle('up', !down); tip.style.setProperty('--ax', `${clamp(t.x + t.w / 2 - left, 18, w - 18)}px`);
    tip.style.left = `${left}px`; tip.style.top = `${down ? t.y + t.h + 12 : Math.max(8, t.y - 12 - th)}px`;
  }
  const visible = (el) => !!el && el.getBoundingClientRect().width > 0;
  const view = (chat) => { if (narrow.matches) $('main').classList.toggle('open', chat); };
  function go(i, dir = 1) {
    if (i < 0) return; if (i >= steps.length) return end();
    const [target, name, body, where] = steps[i]; view(where === 'chat'); const el = document.querySelector(target);
    if (!visible(el)) return go(i + dir, dir); // nút không có trên màn hình này thì bỏ qua
    cur = i; const t = rect(el); seen = JSON.stringify(t);
    small.textContent = `${i + 1} / ${steps.length}`; title.textContent = name; text.textContent = body; ct.style.animation = 'none'; void ct.offsetWidth; ct.style.animation = '';
    nx.textContent = i === steps.length - 1 ? 'Xong' : 'Tiếp'; pv.hidden = i === 0; [...dots.children].forEach((d, k) => d.classList.toggle('on', k === i));
    moveHole(t); placeTip(t); nx.focus({ preventScroll: true });
  }
  function begin() {
    if (cur >= 0) return; back = document.activeElement; opened = !app.current(); if (opened) { const first = app.first(); if (first) app.open(first); else opened = false; }
    steps = STEPS.filter((s) => (s[3] !== 'chat' || app.current()) && (narrow.matches || visible(document.querySelector(s[0])))); dots.replaceChildren(...steps.map(() => h('i')));
    root.hidden = false; void root.offsetWidth; root.classList.add('is-tour'); for (const e of rest()) e.inert = true; hole = null;
    requestAnimationFrame(() => go(0)); // chờ khung chat vẽ xong
    watch = setInterval(() => { const el = cur >= 0 && document.querySelector(steps[cur][0]); if (!visible(el)) return; const t = rect(el), s = JSON.stringify(t); if (s !== seen) { seen = s; moveHole(t); placeTip(t); } }, 250);
  }
  function end() {
    clearInterval(watch); cancelAnimationFrame(anim); root.classList.remove('is-tour'); cur = -1; localStorage.setItem('tour', '1'); for (const e of rest()) e.inert = false;
    if (opened) app.close(); else view(!!app.current()); setTimeout(() => { if (cur < 0) root.hidden = true; }, still.matches ? 0 : 350); (back?.isConnected && back !== document.body ? back : $('helpBtn')).focus({ preventScroll: true });
  }
  nx.onclick = () => go(cur + 1); pv.onclick = () => go(cur - 1, -1); x.onclick = end;
  root.addEventListener('keydown', (e) => { const f = { Escape: end, ArrowRight: nx.onclick, ArrowLeft: pv.onclick }[e.key]; if (f && cur >= 0) { e.preventDefault(); f(); }
    if (e.key === 'Tab') { e.preventDefault(); const b = [x, pv, nx].filter((k) => !k.hidden), i = b.indexOf(document.activeElement); b[(i + (e.shiftKey ? -1 : 1) + b.length) % b.length].focus(); } });
  return begin;
}

function help(app, begin) {
  const dlg = $('help'), row = (a, b) => h('li', {}, a, h('span', { textContent: b }));
  $('helpStatus').replaceChildren(...app.status.map(([name, tone, tip]) => row(h('span', { className: `chip ${tone}`, textContent: name }), tip)));
  $('helpSender').replaceChildren(...app.sender.map(([name, tip]) => row(h('b', { textContent: name }), tip)));
  $('helpBtn').hidden = false;
  $('helpBtn').onclick = () => {
    $('helpStart').replaceChildren(...app.start().map(([done, name, note, pane]) => h('li', {}, h('button', { type: 'button', className: done ? 'done' : '', onclick: () => { dlg.close(); app.settings(pane); } },
      h('span', { className: 'tick' }, done ? svg('ic', '<path d="m5.5 12.5 4 4 9-9.5"/>', '0 0 24 24') : null), h('b', { textContent: name }), h('span', { className: 'muted', textContent: note })))));
    dlg.showModal();
  };
  $('helpClose').onclick = () => dlg.close(); $('helpTour').onclick = () => { dlg.close(); begin(); };
}

export function start(app) {
  tips(); selects(); const begin = tour(app); help(app, begin);
  // Lần đầu mở app thì tự đi một vòng, khi đã có hội thoại và không có cửa sổ nào đang mở
  if (!localStorage.getItem('tour')) { let n = 0; const t = setInterval(() => { if (++n > 40) return clearInterval(t); if (!app.first() || document.hidden || app.current() || document.querySelector('dialog[open]')) return; clearInterval(t); begin(); }, 1500); }
}
