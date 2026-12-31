const $ = (id) => document.getElementById(id);
const h = (tag, props = {}, ...kids) => { const e = Object.assign(document.createElement(tag), props); e.append(...kids.filter((k) => k !== null && k !== undefined && k !== '')); return e; };
const STATUS = { idle: ['Không cần xử lý', ''], waiting: ['Khách đang chờ', 'warn'], thinking: ['AI đang soạn', 'info'], draft: ['Chờ duyệt', 'info'], human: ['Cần người', 'bad'], sending: ['Đang gửi', 'info'], sent: ['Đã trả lời', 'ok'], error: ['Có lỗi', 'bad'] };
const statusOf = (c) => (c.bot && c.status === 'sent' ? ['Bot đã trả lời', 'ok', 'Bot của TikCRM đã trả lời tin cuối của khách nên app không soạn nữa. Bạn vẫn bấm Soạn bằng AI được.'] : [...STATUS[c.status], STATUS_TIP[c.status]]);
const STATUS_TIP = { waiting: 'Khách đã nhắn nhưng chưa có câu trả lời.', thinking: 'AI đang viết câu trả lời.', draft: 'AI đã soạn xong nháp, chờ bạn xem và gửi.', human: 'Việc bạn phải tự quyết, như hoàn tiền, khiếu nại hoặc khách gửi ảnh.', sending: 'Đang gửi tin cho khách.', sent: 'Tin cuối của khách đã được trả lời.', error: 'Chưa soạn hoặc chưa gửi được. Mở ra để xem lý do.', idle: 'Không có tin nào của khách cần trả lời.' };
const MODES = { off: 'Tắt', draft: 'Soạn, chờ duyệt', auto: 'Tự gửi' };
const TABS = [['todo', 'Cần làm', ['waiting', 'thinking', 'draft', 'human', 'sending', 'error']], ['draft', 'Chờ duyệt', ['draft']], ['human', 'Cần người', ['human', 'error']], ['all', 'Tất cả', null]];
const convs = new Map(), typed = new Map(), translated = new Map(), history = new Map();
let repUi = null, alertInfo = null, careUi = null, reasons = [], situations = {}; // phần kế hoạch chăm sóc, nằm ở care.js
let accounts = { list: [] }, autoDays = 0, shops = [], settings = {}, log = [], ai = {}, stats = {}, cur = '', tab = 'todo', online = false, pending = 0;

const pad = (n) => String(n).padStart(2, '0');
const when = (sec) => { if (!sec) return ''; const d = new Date(sec * 1000), t = `${pad(d.getHours())}:${pad(d.getMinutes())}`; return d.toDateString() === new Date().toDateString() ? t : `${pad(d.getDate())}/${pad(d.getMonth() + 1)} ${t}`; };
const modeOf = (c) => settings.shopModes?.[c.shopId] || settings.defaultMode;
const once = (fn) => { let q; return () => { q ??= requestAnimationFrame(() => { q = undefined; fn(); }); }; };
const svg = (cls, body, box = '0 0 24 24') => { const t = document.createElement('template'); t.innerHTML = `<svg class="${cls}" viewBox="${box}" aria-hidden="true">${body}</svg>`; return t.content.firstChild; };
const still = matchMedia('(prefers-reduced-motion: reduce)');

/* Lucian UX/UI Prompt #219 · MIT License (c) 2026 Seokwoooo · https://lucianlabs.dev/uxui-prompt/#219
   Nền mới lan thành hình tròn từ nút. Chưa bấm lần nào thì theo màu của máy. */
const sysDark = matchMedia('(prefers-color-scheme: dark)'), root = document.documentElement;
function setTheme(t) { root.dataset.theme = t; const l = t === 'dark' ? 'Chuyển sang nền sáng' : 'Chuyển sang nền tối'; $('theme').setAttribute('aria-label', l); $('theme').title = l; }
const wantTheme = () => localStorage.getItem('theme') || (sysDark.matches ? 'dark' : 'light');
setTheme(wantTheme()); sysDark.addEventListener('change', () => setTheme(wantTheme()));
$('theme').onclick = () => {
  const t = root.dataset.theme === 'dark' ? 'light' : 'dark', go = () => { localStorage.setItem('theme', t); setTheme(t); };
  if (still.matches || !document.startViewTransition) return go();
  const b = $('theme').getBoundingClientRect(), x = b.left + b.width / 2, y = b.top + b.height / 2, far = Math.hypot(Math.max(x, innerWidth - x), Math.max(y, innerHeight - y));
  document.startViewTransition(go).ready.then(() => root.animate({ clipPath: [`circle(0px at ${x}px ${y}px)`, `circle(${far}px at ${x}px ${y}px)`] }, { duration: 700, easing: 'cubic-bezier(.65,0,.35,1)', pseudoElement: '::view-transition-new(root)' })).catch(() => {});
};

/* Lucian UX/UI Prompt #416 · MIT License (c) 2026 Seokwoooo · https://lucianlabs.dev/uxui-prompt/#416
   Thanh chọn có nền trượt. follow = phím mũi tên chọn luôn; không thì chỉ chuyển tiêu điểm. */
function segmented(box, items, onPick, follow) {
  const th = h('span', { className: 'u416-th' }); th.setAttribute('aria-hidden', 'true'); let cur = -1;
  const tabs = items.map(([id, name], i) => { const b = h('button', { type: 'button', className: 'u416-tab', onclick: () => onPick(id) }, h('span', { textContent: name }));
    b.onkeydown = (e) => { const n = items.length, to = { ArrowRight: i + 1, ArrowLeft: i - 1, Home: 0, End: n - 1 }[e.key]; if (to === undefined) return; e.preventDefault(); const k = (to + n) % n; tabs[k].focus(); if (follow) onPick(items[k][0]); }; return b; });
  box.replaceChildren(th, ...tabs);
  const place = (dir) => { const t = tabs[cur]; if (!t || !box.clientWidth) return; if (!dir) th.style.transition = 'none';
    th.style.setProperty('--tl', dir > 0 ? '.62s' : '.38s'); th.style.setProperty('--tr', dir > 0 ? '.38s' : '.62s');
    th.style.setProperty('--l', `${t.offsetLeft}px`); th.style.setProperty('--r', `${box.clientWidth - t.offsetLeft - t.offsetWidth}px`); if (!dir) { void th.offsetWidth; th.style.transition = ''; } };
  new ResizeObserver(() => place(0)).observe(box);
  return { tabs, set(id) { const i = items.findIndex((x) => x[0] === id); if (i === cur) return; const dir = cur < 0 ? 0 : i > cur ? 1 : -1; cur = i; box.dataset.value = id; tabs.forEach((t, k) => { t.setAttribute('aria-pressed', k === i); t.tabIndex = k === i ? 0 : -1; }); place(dir); } };
}

/* Lucian UX/UI Prompt #435 · MIT License (c) 2026 Seokwoooo · https://lucianlabs.dev/uxui-prompt/#435
   Bỏ nút Hoàn tác vì không có gì để hoàn tác; thông báo dài được xuống dòng. */
const X = '<path d="M6 6l12 12M18 6 6 18"/>', rg = $('toasts'), GAP = 8, MAX = 3; let toasts = [], fan = false, leaveT = 0;
function layout() {
  const live = toasts.filter((t) => !t.gone), n = live.length; let up = 0;
  live.slice().reverse().forEach((t, i) => { const put = (k, v) => t.el.style.setProperty(k, v); put('--y', `${fan ? -up : -i * 11}px`); put('--s', fan ? 1 : (1 - i * 0.055).toFixed(3)); put('--o', i < MAX ? 1 : 0); t.el.style.zIndex = 20 - i; t.el.classList.toggle('is-back', !fan && i > 0); up += t.el.offsetHeight + GAP; });
  rg.style.height = `${n ? (fan ? up : live[n - 1].el.offsetHeight + 20) : 0}px`;
}
function timer(t) { clearTimeout(t.tm); t.t0 = Date.now(); if (!fan) t.tm = setTimeout(() => dismiss(t), t.left); }
function dismiss(t, dir) {
  if (t.gone) return; t.gone = true; clearTimeout(t.tm); const { el } = t, done = () => { el.remove(); toasts = toasts.filter((x) => x !== t); if (!toasts.length) setFan(false); };
  if (el.contains(document.activeElement)) toasts.filter((x) => !x.gone).at(-1)?.el.querySelector('button').focus({ preventScroll: true });
  el.style.pointerEvents = 'none'; layout(); if (still.matches) return done();
  const y = el.style.getPropertyValue('--y') || '0px', k = el.style.getPropertyValue('--s') || '1';
  el.animate(dir ? [{ transform: `translate3d(${t.dx}px,${y},0)`, opacity: 1 }, { transform: `translate3d(${dir * 380}px,${y},0) rotate(${dir * 6}deg)`, opacity: 0 }] : [{ opacity: 1 }, { transform: `translate3d(0,calc(${y} + 14px),0) scale(${k * 0.94})`, opacity: 0 }], { duration: 260, easing: 'cubic-bezier(.4,0,.6,1)', fill: 'forwards' }).onfinish = done;
}
function setFan(v) { if (fan === v) return; fan = v; rg.classList.toggle('is-paused', v); for (const t of toasts) if (!t.gone) { if (v) { clearTimeout(t.tm); t.left = Math.max(500, t.left - (Date.now() - t.t0)); } else timer(t); } layout(); }
rg.onpointerenter = () => { clearTimeout(leaveT); setFan(true); }; rg.onpointerleave = () => { clearTimeout(leaveT); leaveT = setTimeout(() => { if (!rg.contains(document.activeElement)) setFan(false); }, 120); };
rg.addEventListener('focusin', () => setFan(true)); rg.addEventListener('focusout', (e) => { if (!rg.contains(e.relatedTarget)) setFan(false); });
rg.onkeydown = (e) => { if (e.key !== 'Escape') return; const t = toasts.find((x) => x.el.contains(e.target)); if (t) { e.preventDefault(); e.stopPropagation(); dismiss(t); } };
function toast(text, kind = 'ok') {
  const host = [...document.querySelectorAll('dialog[open]')].at(-1) || document.body; if (rg.parentNode !== host) host.append(rg); // cửa sổ đang mở che phần còn lại của trang
  const x = h('button', { type: 'button', className: 'u435-x' }, svg('ic', X)), bar = h('i'), pb = h('span', { className: 'u435-pb' }, bar); x.setAttribute('aria-label', 'Đóng thông báo');
  const t = { left: kind === 'bad' ? 8000 : 4500, dx: 0 }; bar.style.animationDuration = `${t.left}ms`;
  const el = t.el = h('div', { className: `u435-t ${kind}` }, h('span', { className: 'u435-ic' }, svg('', kind === 'bad' ? '<path d="M12 6v7M12 17.5v.1"/>' : '<path d="m6 12.5 4 4 8-9"/>')), h('span', { className: 'u435-tx', textContent: text }), x, pb);
  x.onclick = () => dismiss(t); let x0 = null;
  el.onpointerdown = (e) => { if (e.button || e.target.closest('button')) return; x0 = e.clientX; el.classList.add('is-drag'); el.setPointerCapture(e.pointerId); };
  el.onpointermove = (e) => { if (x0 === null) return; t.dx = e.clientX - x0; el.style.setProperty('--x', `${t.dx}px`); };
  el.onpointerup = el.onpointercancel = () => { if (x0 === null) return; x0 = null; if (Math.abs(t.dx) > 80) return dismiss(t, Math.sign(t.dx)); el.classList.remove('is-drag'); el.style.setProperty('--x', '0px'); t.dx = 0; };
  toasts.push(t); el.style.cssText += 'transition:none'; el.style.setProperty('--y', '84px'); el.style.setProperty('--s', '.9'); el.style.setProperty('--o', '0'); el.classList.add('is-in'); rg.append(el); void el.offsetWidth; el.style.transition = '';
  const live = toasts.filter((q) => !q.gone); if (live.length > MAX) dismiss(live[0]); timer(t); layout();
}

// Hộp hỏi thay cho hộp của trình duyệt. Trả về true khi bấm nút chính; ESC hoặc nút kia là false.
let answer = null;
function ask(title, text, yes, no = 'Hủy', danger = false) {
  $('askTitle').textContent = title; $('askText').textContent = text; $('askYes').textContent = yes; $('askNo').textContent = no; $('askYes').className = `btn ${danger ? 'danger solid' : 'primary'}`;
  return new Promise((done) => { answer = done; $('ask').showModal(); $('askNo').focus(); });
}
const reply = (v) => { const f = answer; answer = null; if (v !== undefined) $('ask').close(); f?.(!!v); };
$('askYes').onclick = () => reply(true); $('askNo').onclick = () => reply(false); $('ask').addEventListener('close', () => { if (!$('ask').open) reply(); }); // sự kiện đến muộn: có thể hộp hỏi kế tiếp đã mở
// Cửa sổ đóng thì chuyển thông báo ra chỗ còn nhìn thấy
for (const d of document.querySelectorAll('dialog')) d.addEventListener('close', () => { if (!d.open && d.contains(rg)) ([...document.querySelectorAll('dialog[open]')].at(-1) || document.body).append(rg); });

const TONES = 6;
function avatar(name, url) {
  const n = (name || 'Khách').replace(/^[^\p{L}\p{N}]+/u, '') || 'K', e = h('span', { className: `av a${[...n].reduce((a, c) => a + c.codePointAt(0), 0) % TONES}`, textContent: [...n][0].toUpperCase() }); e.setAttribute('aria-hidden', 'true');
  if (/^https:\/\//.test(url || '')) { const i = h('img', { alt: '', loading: 'lazy', referrerPolicy: 'no-referrer', src: url }); i.onerror = () => i.remove(); e.append(i); }
  return e;
}
async function api(path, body) {
  let r; try { r = await fetch(path, { headers: { ...(accounts.active && { 'X-Account': accounts.active }), ...(body && { 'Content-Type': 'application/json' }) }, ...(body && { method: 'POST', body: JSON.stringify(body) }) }); }
  catch { throw new Error('Ứng dụng đã tắt. Chạy lại start.bat hoặc npm start.'); }
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(j.error || `Lỗi ${r.status}`), { status: r.status });
  return j;
}
const path = (id, a) => `/api/conversations/${encodeURIComponent(id)}/${a}`;

const badKey = () => [401, 403].includes(ai.fault?.status);
function renderTop() {
  const [t, k] = !online ? ['Ứng dụng đã tắt', 'bad'] : stats.authError ? ['Cần đăng nhập lại', 'bad'] : stats.conn === 'connected' ? ['Đã nối TikCRM', 'ok'] : ['Đang kết nối lại', 'warn'];
  $('conn').textContent = t; $('conn').className = `conn ${k}`;
  const y = stats.sync || {}, clock = y.at ? new Date(y.at).toLocaleTimeString('vi', { hour: '2-digit', minute: '2-digit' }) : '';
  $('reqs').textContent = [y.error ? 'Sync TikTok lỗi' : clock ? `Sync TikTok ${clock}` : 'Đang sync TikTok lần đầu', y.bad && `${y.bad}/${y.total} shop không sync được`].filter(Boolean).join(' · '); $('reqs').title = `${stats.requests || 0} request TikCRM trong 1 giờ. Danh sách shop lỗi nằm trong Nhật ký.`; $('reqs').classList.toggle('bad', !!y.error);
  const me = accounts.list.find((a) => a.id === accounts.active); $('accBtn').hidden = !me; $('accName').textContent = me?.name || ''; $('accBtn').setAttribute('aria-label', `Tài khoản TikCRM: ${me?.name || ''}`);
  $('pauseText').textContent = settings.paused ? 'Bật lại AI' : 'Dừng AI';
  $('pause').className = `btn ${settings.paused ? 'primary' : ''}`;
  const lost = [...convs.values()].filter((c) => c.status === 'error' && c.aiFail).length;
  const b = stats.authError ? 'TikCRM từ chối token của tài khoản này. Đăng nhập lại trên web TikCRM, hoặc dán token mới ở Cài đặt, mục Tài khoản TikCRM.'
    : ai.fault ? `${ai.fault.text}. Lỗi từ ${when(ai.fault.at / 1000)}, AI đang không trả lời được${lost ? `, ${lost} khách bị lỡ. Sửa xong app tự soạn lại` : ''}.`
    : ai.ready === false ? 'Chưa chọn AI nên chưa soạn được câu trả lời. Bạn vẫn xem và trả lời tay được.' : settings.paused ? 'AI đang dừng ở mọi shop. Tin mới vẫn hiện nhưng không được soạn hay gửi.' : '';
  $('bannerText').textContent = b; $('bannerAi').hidden = !!stats.authError || (ai.ready !== false && !ai.fault); $('bannerAi').textContent = !ai.fault ? 'Chọn AI' : badKey() ? 'Sửa key' : 'Đổi AI hoặc model'; $('banner').classList.toggle('bad', !!(stats.authError || ai.fault)); $('banner').hidden = !b;
}
const tabBar = segmented($('tabs'), TABS, (id) => { tab = id; renderList(); }, true); tabBar.tabs.forEach((b, i) => { b.prepend(h('b')); b.title = ['Mọi khách đang chờ bạn hoặc AI', 'AI đã soạn xong nháp, chờ bạn gửi', 'Hoàn tiền, khiếu nại, ảnh và các lỗi', 'Tất cả hội thoại'][i]; });
function renderList() {
  const q = $('q').value.trim().toLowerCase(), shop = $('shop').value;
  const base = [...convs.values()].filter((c) => (!shop || c.shopId === shop) && (!q || `${c.buyer.name} ${c.latest?.text || ''} ${c.shopName}`.toLowerCase().includes(q)));
  TABS.forEach(([, , st], i) => { tabBar.tabs[i].firstChild.textContent = base.filter((c) => !st || st.includes(c.status)).length; }); tabBar.set(tab);
  const st = TABS.find((x) => x[0] === tab)[2];
  const items = base.filter((c) => !st || st.includes(c.status)).sort((a, b) => (b.latest?.time || 0) - (a.latest?.time || 0));
  const top = $('convs').scrollTop, focus = document.activeElement?.dataset?.id;
  $('convs').replaceChildren(...(items.length ? items.slice(0, 2000).map((c) => {
    const [name, k, tip] = statusOf(c);
    const b = h('button', { type: 'button', className: ['waiting', 'draft', 'human', 'error'].includes(c.status) ? 'todo' : '', onclick: () => open(c.id) }, avatar(c.buyer.name, c.buyer.avatar),
      h('span', { className: 'row' }, h('b', { textContent: c.buyer.name || 'Khách' }), h('time', { className: 'muted', textContent: when(c.latest?.time) })),
      h('span', { className: 'cut', textContent: (senderOf(c, c.latest) ? `${SENDER[senderOf(c, c.latest)][1]}: ` : '') + (c.latest?.text || '') }),
      h('span', { className: 'row' }, h('span', { className: 'muted', textContent: c.shopName || 'Shop không khả dụng' }), careUi?.listChip(c), h('span', { className: `chip ${k}`, textContent: name, title: tip })));
    b.dataset.id = c.id; if (c.id === cur) b.setAttribute('aria-current', 'true'); return h('li', {}, b);
  }) : [h('li', { className: 'none', textContent: tab === 'all' || q || shop ? 'Không có hội thoại phù hợp.' : 'Không có tin nào cần xử lý.' })]));
  $('convs').scrollTop = top; if (focus) $('convs').querySelector(`[data-id="${CSS.escape(focus)}"]`)?.focus();
  const n = [...convs.values()].filter((c) => ['waiting', 'draft', 'human', 'error'].includes(c.status)).length;
  careUi?.refresh();
  document.title = n ? `(${n}) Bàn trực tin nhắn` : 'Bàn trực tin nhắn';
}
function renderShops() {
  const v = $('shop').value;
  $('shop').replaceChildren(h('option', { value: '', textContent: `Tất cả shop (${shops.length})` }), ...shops.map((s) => h('option', { value: s.id, textContent: s.name })));
  $('shop').value = shops.some((s) => s.id === v) ? v : '';
}
// Ảnh nhỏ, bấm vào thì xem lớn
function photo(url, alt, size) {
  const img = h('img', { src: url, alt, loading: 'lazy', ...(size && { width: size, height: size }) });
  const b = h('button', { type: 'button', className: 'photo', title: 'Bấm để xem lớn', onclick: () => { $('viewImg').src = url; $('viewImg').alt = alt; $('viewErr').hidden = true; $('viewImg').hidden = false; $('viewOpen').href = url; $('viewer').showModal(); } }, img);
  img.onerror = () => { img.remove(); b.textContent = size ? 'Ảnh lỗi' : 'Ảnh không tải được. Bấm để thử lại'; };
  return b;
}
$('viewImg').onerror = () => { if (!$('viewImg').getAttribute('src')) return; $('viewImg').hidden = true; $('viewErr').hidden = false; };
$('viewer').addEventListener('close', () => { $('viewImg').removeAttribute('src'); });
$('viewer').onclick = (e) => { if (!e.target.closest('a')) $('viewer').close(); };
// Ai gửi tin phía shop. Tin không do app này gửi thì là nhân viên trả lời trên TikCRM hoặc Seller Center.
const SENDER = { ai: ['AI tự gửi', 'AI'], aiok: ['AI soạn, bạn gửi', 'AI, bạn gửi'], me: ['Bạn gõ', 'Bạn'], staff: ['Gửi ngoài app', 'Ngoài app'], bot: ['Bot tự động', 'Bot'] };
const SENDER_TIP = { ai: 'AI của app này soạn và gửi, không qua duyệt', aiok: 'AI của app này soạn, bạn bấm gửi nguyên văn', me: 'Bạn gõ hoặc sửa trong app này rồi gửi', staff: 'Có người trả lời trên web TikCRM hoặc TikTok Seller Center. Tin cũ gửi từ app trước khi có nhãn cũng có thể hiện như vậy.', bot: 'Tin tự động của TikTok hoặc TikCRM, không phải AI của app này' };
function senderOf(c, m) {
  if (!m || ['BUYER', 'UNKNOWN', 'SYSTEM'].includes(m.role)) return ''; if (m.role === 'ROBOT') return 'bot';
  const t = m.text.trim(), near = (s) => Math.abs(m.time - s.at);
  const s = (c?.sends || []).filter((x) => near(x) <= 120 && (x.text.length < 75 ? t === x.text : t.startsWith(x.text))).sort((a, b) => near(a) - near(b))[0];
  return s?.by || 'staff';
}
function renderMsgs() {
  const box = $('msgs'), end = box.scrollHeight - box.scrollTop - box.clientHeight < 80;
  const list = history.get(cur);
  if (!list) { box.replaceChildren(h('span', { className: 'sk' }), h('span', { className: 'sk b' }), h('span', { className: 'sk c' }), h('span', { className: 'm sys', textContent: 'Đang tải tin nhắn' })); return; }
  let day = ''; const today = new Date().toDateString();
  box.replaceChildren(...list.filter((m) => m.visible).flatMap((m) => {
    const d = new Date(m.time * 1000), key = d.toDateString(), head = key !== day ? [h('div', { className: 'm sys day', textContent: key === today ? 'Hôm nay' : d.toLocaleDateString('vi', { weekday: 'long', day: '2-digit', month: '2-digit' }) })] : []; day = key;
    if (['NOTIFICATION', 'ALLOCATED_SERVICE'].includes(m.type)) return [...head, h('div', { className: 'm sys', textContent: m.text })];
    const img = m.type === 'IMAGE' && /^https:\/\//.test(m.content.url || '') ? photo(m.content.url, 'Ảnh trong tin nhắn') : null;
    const t = viText(m), can = canVi(m), show = t && viShown(m), busy = viOne.has(m.id);
    const by = senderOf(convs.get(cur), m);
    const e = h('div', { className: `m ${['BUYER', 'UNKNOWN'].includes(m.role) ? '' : `me ${by}`}` }, by ? h('b', { className: 'by', textContent: SENDER[by][0], title: SENDER_TIP[by] }) : null, img || (show ? t : cardText(m)), m.type === 'PRODUCT_CARD' ? h('span', { className: 'swap' }, sizeBtn(String(m.content.product_id || ''))) : null,
      t ? h('button', { type: 'button', className: 'swap', textContent: show ? 'Xem bản gốc' : 'Xem bản dịch', onclick: () => { viPick.set(m.id, !show); renderMsgs(); } }) : busy ? h('span', { className: 'swap', textContent: 'Đang dịch' }) : null,
      h('time', { textContent: `${pad(d.getHours())}:${pad(d.getMinutes())}` }));
    if (can) { e.dataset.msg = m.id; e.tabIndex = 0; }
    return [...head, e];
  }));
  if (end || box.dataset.id !== cur) box.scrollTop = box.scrollHeight;
  box.dataset.id = cur;
}
let translating = false, viInfo = false; // phần tiếng Việt phía trên ô nhập: chỉ hiện khi bấm nút
// Chữ do bạn gõ (khác bản nháp và bản dịch) là ý để AI viết lại bằng ngôn ngữ của khách
const ownIdea = () => { const t = $('text').value.trim(); return !!t && t !== convs.get(cur)?.draft?.text && t !== translated.get(cur)?.text; };
const langs = new Intl.DisplayNames(['vi'], { type: 'language' });
const langName = (code) => { try { return langs.of(code); } catch { return code; } };
// ---- dịch tin khách ----
const vi = new Map(), viPick = new Map(), viOne = new Set(); let viOn = localStorage.getItem('vi') === '1', viBusy = '', viTimer;
const canVi = (m) => m.type === 'TEXT' && /\p{L}/u.test(m.text);
const viText = (m) => { const t = canVi(m) && vi.get(cur)?.[m.id]; return t && t !== m.text ? t : ''; };
// Người dùng đã chọn cho tin này thì theo lựa chọn đó, chưa thì theo nút Tự dịch
const viShown = (m) => viPick.get(m.id) ?? viOn;
async function translateOne(id, m) {
  if (!ai.ready) return toast('Chưa chọn AI. Mở Cài đặt để nhập key', 'bad'); if (viOne.has(m.id)) return;
  if (!vi.get(id)?.[m.id]) {
    viOne.add(m.id); renderMsgs();
    try { vi.set(id, { ...vi.get(id), ...(await api(path(id, 'vi'), { id: m.id })).vi }); }
    catch (e) { toast(`Không dịch được: ${e.message}`, 'bad'); return; } finally { viOne.delete(m.id); if (id === cur) renderMsgs(); }
  }
  viPick.set(m.id, true); if (id !== cur) return;
  renderMsgs(); if (!viText(m)) toast('Tin này đã là tiếng Việt');
}
/* Lucian UX/UI Prompt #038 · MIT License (c) 2026 Seokwoooo · https://lucianlabs.dev/uxui-prompt/#038
   Menu bung ra từ con trỏ, gần mép thì mở ngược lại. Màn cảm ứng: giữ lâu vào tin. */
let menuMsg = null; const msgBox = (m) => $('msgs').querySelector(`[data-msg="${CSS.escape(m.id)}"]`), menuOpen = () => $('menu').classList.contains('is-open');
function closeMenu(back) { if (!menuOpen()) return; $('menu').classList.remove('is-open'); const b = msgBox(menuMsg); b?.classList.remove('is-ctx'); if (back) b?.focus(); }
function openMenu(box, x, y) {
  closeMenu(); menuMsg = history.get(cur)?.find((m) => m.id === box.dataset.msg); if (!menuMsg) return;
  const menu = $('menu'), w = menu.offsetWidth, t = menu.offsetHeight, left = x + w + 8 > innerWidth ? Math.max(8, x - w) : x, top = y + t + 8 > innerHeight ? Math.max(8, y - t) : y;
  $('menuViText').textContent = viText(menuMsg) && viShown(menuMsg) ? 'Xem bản gốc' : 'Dịch sang tiếng Việt';
  menu.style.left = `${left}px`; menu.style.top = `${top}px`; menu.style.transformOrigin = `${left < x ? 'right' : 'left'} ${top < y ? 'bottom' : 'top'}`;
  menu.classList.add('is-open'); box.classList.add('is-ctx'); setTimeout(() => menuOpen() && $('menuVi').focus({ preventScroll: true }), 30);
}
$('msgs').addEventListener('contextmenu', (e) => {
  const box = e.target.closest('[data-msg]'); if (!box || String(getSelection()).trim()) return; // đang bôi đen chữ thì để menu của trình duyệt
  e.preventDefault(); const r = box.getBoundingClientRect(), key = !e.clientX && !e.clientY; openMenu(box, key ? r.left : e.clientX, key ? r.bottom : e.clientY);
});
let holdT = 0; $('msgs').addEventListener('pointerdown', (e) => { const box = e.pointerType === 'touch' && e.target.closest('[data-msg]'); clearTimeout(holdT); if (box && !e.target.closest('button')) holdT = setTimeout(() => openMenu(box, e.clientX, e.clientY), 480); });
for (const t of ['pointerup', 'pointercancel', 'pointermove']) $('msgs').addEventListener(t, () => clearTimeout(holdT));
$('menuVi').onclick = () => { const m = menuMsg; closeMenu(true); if (viText(m) && viShown(m)) { viPick.set(m.id, false); renderMsgs(); } else translateOne(cur, m); };
$('menuCopy').onclick = async () => { const t = viText(menuMsg) && viShown(menuMsg) ? viText(menuMsg) : menuMsg.text; closeMenu(true); try { await navigator.clipboard.writeText(t); toast('Đã sao chép'); } catch { toast('Trình duyệt không cho sao chép', 'bad'); } };
$('menu').onkeydown = (e) => { if (e.key === 'Escape' || e.key === 'Tab') { e.preventDefault(); closeMenu(true); } if (/^Arrow(Up|Down)$/.test(e.key)) { e.preventDefault(); (document.activeElement === $('menuVi') ? $('menuCopy') : $('menuVi')).focus(); } };
addEventListener('pointerdown', (e) => { if (!$('menu').contains(e.target)) closeMenu(); }); addEventListener('resize', () => closeMenu()); addEventListener('blur', () => closeMenu()); $('msgs').addEventListener('scroll', () => closeMenu());
function renderVi() { $('viToggle').checked = viOn; $('viToggle').disabled = !ai.ready; $('viText').textContent = viOn && viBusy === cur && cur ? 'Đang dịch' : 'Dịch đoạn chat'; }
async function loadVi(id) {
  if (!viOn || !ai.ready || !id || id !== cur) return;
  viBusy = id; renderVi();
  try { vi.set(id, { ...vi.get(id), ...(await api(path(id, 'vi'), {})).vi }); if (id === cur) renderMsgs(); }
  catch (e) { if (id === cur) toast(`Không dịch được đoạn chat: ${e.message}`, 'bad'); }
  finally { if (viBusy === id) viBusy = ''; renderVi(); }
}
// Khách hay nhắn vài tin liền nhau: đợi một chút rồi dịch chung một lượt
const viSoon = (id) => { clearTimeout(viTimer); viTimer = setTimeout(() => loadVi(id), 1500); };
/* Lucian UX/UI Prompt #028 · MIT License (c) 2026 Seokwoooo · https://lucianlabs.dev/uxui-prompt/#028 */
let grown = '';
function grow() {
  const ta = $('text'), sig = `${ta.clientWidth}|${ta.value}`, n = ta.value.length, rest = 2000 - n; if (sig === grown || !ta.clientWidth) return; grown = sig;
  const old = ta.style.height; ta.style.transition = 'none'; ta.style.height = '24px'; const full = ta.scrollHeight, need = Math.min(192, full); ta.style.height = old || '24px'; void ta.offsetHeight; ta.style.transition = ''; ta.style.height = `${need}px`; ta.style.overflowY = full > 192 ? 'auto' : 'hidden';
  $('form').style.setProperty('--p', (n / 2000).toFixed(3)); $('form').classList.toggle('is-empty', !n); $('form').classList.toggle('is-near', rest <= 100); $('form').classList.toggle('is-over', rest <= 0); $('count').textContent = rest;
}
new ResizeObserver(grow).observe($('text'));
const nextTodo = () => [...convs.values()].filter((c) => ['draft', 'human', 'error', 'waiting'].includes(c.status)).sort((a, b) => (b.latest?.time || 0) - (a.latest?.time || 0));
function renderEmpty() { const n = nextTodo().length; $('emptyTitle').textContent = n ? `${n} hội thoại cần làm` : 'Không có tin nào đang chờ'; $('emptyText').textContent = n ? 'Chọn một hội thoại bên trái, hoặc bắt đầu từ tin mới nhất.' : 'Tin mới của khách sẽ hiện ở danh sách bên trái.'; $('emptyGo').hidden = !n; }
$('emptyGo').onclick = () => { const c = nextTodo()[0]; if (c) open(c.id); };
function renderChat() {
  const c = convs.get(cur); $('empty').hidden = !!c; $('chat').hidden = !c; if (!c) { renderEmpty(); return; }
  $('cName').textContent = c.buyer.name || 'Khách'; $('cShop').textContent = c.shopName; $('cKnow').textContent = settings.shopKnow?.[c.shopId] ? 'Kiến thức shop' : 'Thêm kiến thức shop';
  if ($('cAvatar').dataset.id !== c.id) { $('cAvatar').dataset.id = c.id; $('cAvatar').replaceChildren(avatar(c.buyer.name, c.buyer.avatar)); }
  modeBar.set(modeOf(c)); renderVi(); careUi?.chat(c);
  const d = c.draft, stale = d && c.latest?.role === 'BUYER' && c.latest.id !== d.forMsg, box = $('draft');
  const lines = [];
  const why = [...new Set([...(c.follow || []), ...(d?.flags || [])])]; // việc còn lại từ lần trước và việc của bản nháp này: gộp một dòng
  if (why.length) lines.push(h('p', { className: 'flags', textContent: `${d ? 'Cần bạn xem' : 'AI đã trả lời. Cần bạn xử lý'}: ${why.join('; ')}` }));
  if (c.error) lines.push(h('p', { className: 'err', textContent: c.error }));
  if (d) {
    if (d.photoVi) lines.push(h('p', { textContent: `AI thấy trong ảnh: ${d.photoVi}` }));
    if (d.size) lines.push(h('p', { className: 'muted sizeOf' }, d.size.id ? `${d.size.used ? 'Tư vấn theo bảng size của' : 'Khách đang hỏi size của'}: ${d.size.title.length > 70 ? `${d.size.title.slice(0, 70)}…` : d.size.title} ` : 'Chưa rõ khách hỏi size món nào nên AI chưa dùng bảng size.', d.size.id ? sizeBtn(d.size.id) : null));
    if (viInfo && d.lang && !translated.has(cur)) lines.push(h('p', { className: 'muted', textContent: `Trả lời bằng: ${langName(d.lang)}` }));
    if (viInfo && d.customerVi) lines.push(h('p', { textContent: `Khách muốn: ${d.customerVi}` }));
    if (viInfo && d.vi && !translated.has(cur)) lines.push(h('p', { className: 'muted', textContent: `Bản dịch câu trả lời của AI: ${d.vi}` }));
    if (stale) lines.push(h('p', { className: 'flags', textContent: 'Khách vừa nhắn thêm sau bản nháp này.' }));
  }
  const tr = translated.get(cur);
  $('viInfo').hidden = !tr && !d?.vi && !d?.customerVi; $('viInfo').textContent = viInfo ? 'Ẩn tiếng Việt' : 'Xem tiếng Việt'; $('viInfo').setAttribute('aria-expanded', viInfo);
  if (viInfo && tr) lines.push(h('div', { className: 'trans' },
    h('p', {}, h('b', { textContent: `AI đã viết bằng ${tr.lang ? langName(tr.lang) : 'ngôn ngữ của khách'}` })),
    h('p', { textContent: `Bạn viết: ${tr.src}` }), tr.back ? h('p', { textContent: `Dịch ngược để kiểm tra: ${tr.back}` }) : '',
    h('button', { type: 'button', className: 'swap', textContent: 'Trở lại câu của bạn', onclick: () => { typed.set(cur, tr.src); translated.delete(cur); renderChat(); $('text').focus(); } })));
  box.replaceChildren(...lines); box.hidden = !lines.length;
  // Không ghi đè nội dung người dùng đang gõ
  const want = typed.get(cur) ?? d?.text ?? '';
  if ($('text').value !== want) $('text').value = want;
  const working = ['thinking', 'sending'].includes(c.status);
  $('send').disabled = working || pending > 0 || !c.available || !$('text').value.trim(); $('sendText').textContent = c.status === 'sending' ? 'Đang gửi' : 'Gửi cho khách';
  $('redo').disabled = working || pending > 0 || !ai.ready || !c.available; $('redo').classList.toggle('is-busy', c.status === 'thinking' || translating); $('redoText').textContent = c.status === 'thinking' ? 'AI đang soạn' : translating ? 'AI đang viết' : ownIdea() ? 'Soạn từ ý của bạn' : d || translated.has(cur) ? 'Soạn lại' : 'Soạn bằng AI';
  $('skip').disabled = working || pending > 0 || ['idle', 'sent'].includes(c.status);
  grow();
}
// Thẻ sản phẩm chỉ có ID, nên tra tên và giá rồi hiện thay cho ID
const products = new Map();
const cardText = (m) => { const p = m.type === 'PRODUCT_CARD' && products.get(String(m.content.product_id)); return p ? `[Sản phẩm] ${p.title}${p.variants[0]?.price ? `, ${p.variants[0].price}` : ''}` : m.text; };
async function loadProducts(id) {
  if (!history.get(id)?.some((m) => m.type === 'PRODUCT_CARD' && !products.has(String(m.content.product_id)))) return;
  try { for (const p of (await api(path(id, 'products'))).products) products.set(p.product_id, p); if (id === cur) renderMsgs(); } catch { /* vẫn hiện ID */ }
}
const ORDER_STATUS = { UNPAID: 'Chưa thanh toán', ON_HOLD: 'Đang giữ đơn', AWAITING_SHIPMENT: 'Chờ gửi hàng', AWAITING_COLLECTION: 'Chờ hãng lấy hàng', PARTIALLY_SHIPPING: 'Đã gửi một phần', IN_TRANSIT: 'Đang giao', DELIVERED: 'Đã giao', COMPLETED: 'Hoàn tất', CANCELLED: 'Đã hủy' };
const line = (name, value) => (value ? h('p', {}, h('span', { textContent: name }), h('b', { textContent: value })) : null);
/* Lucian UX/UI Prompt #008 · MIT License (c) 2026 Seokwoooo · https://lucianlabs.dev/uxui-prompt/#008 */
function copyBox(name, value) {
  const b = h('button', { type: 'button', className: 'u008-btn' }, svg('ic u008-cp', '<rect x="8.5" y="8.5" width="11" height="11" rx="2.5"/><path d="M15.5 8.5V6.5a2 2 0 0 0-2-2h-7a2 2 0 0 0-2 2v7a2 2 0 0 0 2 2h2"/>'), svg('ic u008-ok', '<path d="M5.5 12.5l4.2 4.2L18.5 8"/>')); b.setAttribute('aria-label', `Chép mã vận đơn ${value}`);
  const e = h('div', { className: 'u008' }, h('div', { className: 'u008-box' }, h('div', { className: 'u008-code' }, h('small', { textContent: name }), h('b', { textContent: value })), b)); let t;
  b.onclick = async () => { try { await navigator.clipboard.writeText(value); } catch { return toast('Trình duyệt không cho sao chép', 'bad'); } clearTimeout(t); e.classList.remove('is-copied'); void e.offsetWidth; e.classList.add('is-copied'); toast('Đã chép mã vận đơn'); t = setTimeout(() => e.classList.remove('is-copied'), 1800); };
  return e;
}
/* Lucian UX/UI Prompt #087 · MIT License (c) 2026 Seokwoooo · https://lucianlabs.dev/uxui-prompt/#087
   Bước và giờ lấy từ đơn thật. Xe chạy một lần khi mở đơn. */
const STEPS = ['Đã đặt', 'Chờ lấy', 'Đang giao', 'Đã giao'], AT = { UNPAID: 0, ON_HOLD: 0, AWAITING_SHIPMENT: 0, AWAITING_COLLECTION: 1, PARTIALLY_SHIPPING: 2, IN_TRANSIT: 2, DELIVERED: 3, COMPLETED: 3 };
function track(o) {
  const at = AT[o.status]; if (at === undefined) return null;
  const e = h('div', {}, h('div', { className: 'u087-trk' }, h('span', { className: 'u087-line' }, h('i')), h('span', { className: 'u087-dots' }, ...STEPS.map((_, i) => h('span', { className: i <= at ? 'on' : '' }))),
    h('span', { className: 'u087-truck' }, svg('', '<rect x="2" y="6" width="24" height="18" rx="3" fill="#06B6D4"/><path d="M26 11h8l6 7v6H26z" fill="#22C3A6"/><path d="M29 13.5h4l3.5 4H29z" fill="#E6FBF7"/><circle cx="10" cy="26" r="4" fill="#16151B" stroke="#fff" stroke-width="2"/><circle cx="33" cy="26" r="4" fill="#16151B" stroke="#fff" stroke-width="2"/><rect x="6" y="10" width="10" height="3" rx="1.5" fill="#fff" opacity=".7"/>', '0 0 44 34'), h('span', { className: 'u087-flag' }, svg('', '<path d="M3 7.4l2.6 2.6L11 4.6"/>', '0 0 14 14')))),
  h('div', { className: 'u087-labs' }, ...STEPS.map((t, i) => h('span', { className: i === at ? 'on' : '', textContent: t })))); e.setAttribute('aria-hidden', 'true'); // trạng thái đã có bằng chữ ở trên
  requestAnimationFrame(() => requestAnimationFrame(() => { e.style.setProperty('--p', at / (STEPS.length - 1)); if (at) { e.classList.add('is-moving'); setTimeout(() => { e.classList.remove('is-moving'); e.classList.toggle('is-done', at === 3); }, still.matches ? 0 : 1000); } }));
  return e;
}
// Yêu cầu hoàn: tên bước theo trang quản lý của TikCRM. [chữ, cần shop làm gì đó]
const RETURN_TYPE = { RETURN_AND_REFUND: 'Trả hàng và hoàn tiền', REFUND: 'Hoàn tiền', REPLACEMENT: 'Gửi hàng thay thế', EXCHANGE: 'Đổi hàng' };
const RETURN_STATUS = { RETURN_OR_REFUND_REQUEST_PENDING: 'Chờ shop xử lý', REPLACEMENT_REQUEST_PENDING: 'Chờ shop xử lý', EXCHANGE_REQUEST_PENDING: 'Chờ shop xử lý', AWAITING_BUYER_SHIP: 'Chờ khách gửi trả', BUYER_SHIPPED_ITEM: 'Khách đã gửi trả', RETURN_OR_REFUND_REQUEST_SUCCESS: 'Shop đã đồng ý', RETURN_OR_REFUND_REQUEST_COMPLETE: 'Đã hoàn tất', RETURN_OR_REFUND_REQUEST_CANCEL: 'Đã đóng yêu cầu', REFUND_OR_RETURN_REQUEST_REJECT: 'Shop đã từ chối', REJECT_RECEIVE_PACKAGE: 'Shop từ chối hàng trả', REPLACEMENT_REQUEST_COMPLETE: 'Shop đã đồng ý', REPLACEMENT_REQUEST_CANCEL: 'Đã hủy', REPLACEMENT_REQUEST_REJECT: 'Shop đã từ chối', REPLACEMENT_REQUEST_REFUND_SUCCESS: 'Hoàn tiền thay vì gửi lại', EXCHANGE_REQUEST_COMPLETE: 'Đã đổi hàng', EXCHANGE_REQUEST_CANCEL: 'Đã hủy' };
const returnBox = (r) => h('div', { className: `due ret ${/_PENDING$/.test(r.status) ? 'wait' : ''}` }, h('p', { className: 'retTop' }, h('b', { textContent: RETURN_TYPE[r.type] || 'Yêu cầu hoàn' }), h('strong', { textContent: RETURN_STATUS[r.status] || r.status })),
  line('Lý do', r.reason), line('Số tiền', Number(r.total) > 0 ? `${r.total} ${r.currency}` : ''), line('Ngày gửi yêu cầu', when(r.createdAt)), r.respondBy > Date.now() / 1000 ? line('Hạn shop phản hồi', when(r.respondBy)) : null);
const scanItem = (e) => h('li', {}, h('b', { textContent: e.text }), h('small', { textContent: when(e.at) }));
function scanBox(s) {
  const more = s.events.slice(3);
  return h('div', { className: 'scans' }, h('p', { className: 'scanTop' }, h('b', { textContent: 'Hành trình' }), h('small', { className: 'muted', textContent: s.checkedAt ? `TikCRM cập nhật ${when(s.checkedAt)}` : '' })),
    h('ol', { className: 'u087-log' }, ...s.events.slice(0, 3).map(scanItem)), more.length ? h('details', {}, h('summary', { textContent: `Xem ${more.length} lần quét cũ hơn` }), h('ol', { className: 'u087-log old' }, ...more.map(scanItem))) : null);
}
// Bảng size: ảnh gốc cạnh số đo AI đọc được, sửa được từng ô
let sizeAt = null;
const sizeBtn = (productId) => (productId && convs.get(cur)?.shopId ? h('button', { type: 'button', className: 'linkBtn', textContent: 'Bảng size', onclick: () => openSizes(convs.get(cur).shopId, productId) }) : null);
function renderSizes(r) {
  const c = r.chart, say = $('sizeState'); $('sizeName').textContent = r.title;
  $('sizePic').replaceChildren(/^https:\/\//.test(r.image) ? photo(r.image, 'Ảnh bảng size') : h('p', { className: 'muted', textContent: r.image ? 'Không xem được ảnh này.' : '' }));
  say.className = c?.check ? 'flags' : 'muted';
  say.textContent = !r.image ? 'Sản phẩm này không có ảnh bảng size.' : !c ? 'AI chưa đọc bảng size này. AI tự đọc khi khách hỏi size, hoặc bấm nút bên dưới để đọc ngay.' : c.check ? `AI chưa dùng số đo này: ${c.check}. So với ảnh, sửa nếu sai rồi bấm Lưu.` : c.by === 'me' ? 'Bạn đã kiểm tra. AI đang dùng số đo này.' : 'AI đã đọc hai lần, kết quả khớp nhau và đang được dùng để tư vấn.';
  $('sizeSave').hidden = !c; $('sizeRead').hidden = !r.image; $('sizeRead').textContent = c ? 'Đọc lại bằng AI' : 'Đọc bằng AI'; $('sizeRead').disabled = !ai.ready;
  if (!c) return $('sizeEdit').replaceChildren();
  const pick = (id, label, value, list) => { const s = h('select', { id }, ...list.map(([v, t]) => h('option', { value: v, textContent: t }))); s.value = value; return h('label', { className: 'field' }, label, s); };
  const cell = (v, label) => { const i = h('input', { type: 'text', value: v, maxLength: 20 }); i.setAttribute('aria-label', label); return i; };
  $('sizeEdit').replaceChildren(h('div', { className: 'sizePick' }, pick('sizeUnit', 'Đơn vị', c.unit, [['', 'Chưa rõ'], ['inch', 'inch'], ['cm', 'cm']]), pick('sizeOn', 'Số đo của', c.on, [['garment', 'Sản phẩm'], ['body', 'Người mặc'], ['unknown', 'Chưa rõ']])),
    h('div', { className: 'sizeTable' }, h('table', {}, h('thead', {}, h('tr', {}, h('th', { textContent: 'Size' }), ...c.columns.map((k) => h('th', { textContent: k })))),
      h('tbody', {}, ...c.rows.map((row) => h('tr', {}, h('th', { textContent: row.size }), ...row.values.map((v, i) => h('td', {}, cell(v, `${row.size}, ${c.columns[i]}`)))))))));
}
async function sizeCall(extra, busy) {
  const at = sizeAt, buttons = [$('sizeSave'), $('sizeRead')]; buttons.forEach((b) => { b.disabled = true; }); if (busy) { $('sizeState').className = 'muted'; $('sizeState').textContent = busy; }
  try { const r = await api('/api/size-chart', { shopId: at.shopId, productId: at.productId, ...extra }); if (sizeAt === at) { at.r = r; renderSizes(r); } return true; }
  catch (e) { if (sizeAt === at) { if (at.r) renderSizes(at.r); $('sizeState').className = 'err'; $('sizeState').textContent = e.message; } return false; }
  finally { if (sizeAt === at) { $('sizeSave').disabled = false; $('sizeRead').disabled = !ai.ready; } }
}
function openSizes(shopId, productId) { sizeAt = { shopId, productId }; $('sizeName').textContent = ''; $('sizePic').replaceChildren(); $('sizeEdit').replaceChildren(); $('sizeSave').hidden = $('sizeRead').hidden = true; $('sizes').showModal(); sizeCall({}, 'Đang tải'); }
$('sizeClose').onclick = () => $('sizes').close(); $('sizes').onclose = () => { sizeAt = null; };
$('sizeRead').onclick = () => sizeCall({ read: true }, 'AI đang đọc ảnh, mất khoảng 10 giây');
$('sizeSave').onclick = async () => { const c = sizeAt.r.chart, rows = [...$('sizeEdit').querySelectorAll('tbody tr')].map((tr, i) => ({ size: c.rows[i].size, values: [...tr.querySelectorAll('input')].map((x) => x.value) }));
  if (await sizeCall({ chart: { ...c, unit: $('sizeUnit').value, on: $('sizeOn').value, rows } })) toast('Đã lưu. AI dùng số đo này từ câu soạn tiếp theo'); };
function orderCard(o) {
  const live = !['DELIVERED', 'COMPLETED', 'CANCELLED'].includes(o.status), due = live ? [!o.shippedAt && line('Hạn gửi hàng', when(o.shipBy)), line('Dự kiến giao trước', when(o.deliverBy))].filter(Boolean) : [];
  const steps = [[o.cancelledAt, 'Đã hủy', o.cancelReason], [o.deliveredAt, 'Đã giao'], [o.shippedAt, 'Hãng nhận hàng'], [o.time, 'Đặt hàng']].filter((x) => x[0]);
  return h('div', { className: 'order' }, h('div', { className: 'orderTop' }, h('b', { textContent: ORDER_STATUS[o.status] || o.status }), h('strong', { textContent: `${o.total} ${o.currency}` })), h('p', { className: 'orderId', textContent: `Đơn ${o.id}` }),
    track(o), ...o.items.map((i) => h('div', { className: 'item' }, /^https:\/\//.test(i.image || '') ? photo(i.image, `Ảnh ${i.name}`, 46) : null, h('div', {}, h('b', { textContent: i.name, title: i.name }), h('span', { className: 'muted', textContent: [i.sku, `${i.price} ${o.currency}`].filter(Boolean).join(' · ') }), sizeBtn(i.productId)))),
    o.shipTo ? h('div', { className: 'due' }, line('Người nhận', o.shipTo.name), line('Điện thoại', o.shipTo.phone), line('Địa chỉ', o.shipTo.address)) : null,
    ...(o.returns || []).map(returnBox), o.returns === null ? h('p', { className: 'muted', textContent: 'Chưa tra được yêu cầu hoàn của đơn này.' }) : null,
    ...(o.parcels || []).map((p) => copyBox(p.carrier || 'Mã vận đơn', p.tracking)), due.length ? h('div', { className: 'due' }, ...due) : null,
    h('ol', { className: `u087-log ${o.cancelledAt ? 'off' : ''}` }, ...steps.map(([t, name, note]) => h('li', {}, h('b', { textContent: name }), h('small', { textContent: [when(t), note].filter(Boolean).join(' · ') })))), o.scans ? scanBox(o.scans) : null);
}
async function loadOrders(id) {
  const box = $('orders'), say = (t) => { box.className = 'muted'; box.textContent = t; };
  box.className = ''; box.replaceChildren(h('span', { className: 'sk' }), h('span', { className: 'sk' })); box.setAttribute('aria-busy', 'true');
  let r; try { r = await api(path(id, 'orders')); } catch (e) { r = { error: e.message }; }
  if (id !== cur) return; box.setAttribute('aria-busy', 'false'); box.scrollTop = 0;
  if (!r.orders) return say(r.error || (convs.get(id)?.buyer.id ? 'TikCRM chưa trả được đơn hàng. Bấm lại hội thoại để thử lại.' : 'Chưa có ID của khách nên chưa tra được đơn. App đang tải bổ sung, thử lại sau 2 phút.'));
  if (!r.orders.length) return say('Khách chưa có đơn ở shop này.');
  box.replaceChildren(...r.orders.map(orderCard));
}
const setInfo = (v) => { const m = $('msgs'), end = m.scrollHeight - m.scrollTop - m.clientHeight < 80; $('main').classList.toggle('info', v); $('infoBtn').setAttribute('aria-expanded', v); if (end) m.scrollTop = m.scrollHeight; };
// Màn vừa và nhỏ: bảng đơn hàng chỉ nằm trên vùng tin nhắn, không che các nút phía trên và ô trả lời
new ResizeObserver(() => { const a = $('msgs').getBoundingClientRect(), b = $('main').getBoundingClientRect(); if (a.height) { $('main').style.setProperty('--mt', `${a.top - b.top}px`); $('main').style.setProperty('--mh', `${a.height}px`); } }).observe($('msgs'));
$('infoBtn').onclick = () => { setInfo(!$('main').classList.contains('info')); if ($('main').classList.contains('info')) $('sideClose').focus(); }; $('sideClose').onclick = () => { setInfo(false); $('infoBtn').focus(); };
$('side').onkeydown = (e) => { if (e.key === 'Escape' && $('main').classList.contains('info')) $('sideClose').click(); };
async function loadMsgs(id) {
  try { const r = await api(path(id, 'messages')); history.set(id, r.messages); if (id === cur) renderMsgs(); loadProducts(id); loadVi(id); }
  catch (e) { if (id === cur) $('msgs').replaceChildren(h('div', { className: 'm sys', textContent: `Không tải được tin nhắn: ${e.message}` })); }
}
function open(id) { if (id !== cur) { viInfo = false; setInfo(false); } cur = id; closeMenu(); $('main').classList.add('open'); renderList(); renderChat(); renderMsgs(); loadMsgs(id); loadOrders(id); }
async function act(fn) { pending++; renderChat(); try { await fn(); } catch (e) { toast(e.message, 'bad'); } finally { pending--; renderChat(); } }

const later = { list: once(renderList), chat: once(renderChat), msgs: once(renderMsgs), top: once(renderTop) };
const es = new EventSource('/api/events');
const on = (n, f) => es.addEventListener(n, (e) => f(JSON.parse(e.data)));
es.onerror = () => { online = false; later.top(); };
on('snapshot', (s) => {
  const before = accounts.active; accounts = s.accounts || { list: [] };
  if (before && before !== accounts.active) leaveAccount();
  online = true; convs.clear(); s.convs.forEach((c) => convs.set(c.id, c)); ({ shops, settings, log, ai, stats } = s); autoDays = s.autoDays || 0; reasons = s.reasons || []; situations = s.situations || {}; alertInfo = s.alert || null; repUi?.alert(); $('demo').hidden = !s.demo;
  syncSettings();
  renderTop(); renderShops(); renderList(); renderChat(); renderLog(); if (cur) loadMsgs(cur);
});
on('conv', (c) => { convs.set(c.id, c); later.list(); if (ai.fault) later.top(); if (c.id === cur || !cur) later.chat(); if (c.id === cur) later.msgs(); });
on('message', ({ id, message }) => { const l = history.get(id); if (!l || l.some((m) => m.id === message.id)) return; l.push(message); if (id === cur) { later.msgs(); viSoon(id); } });
on('messages', ({ id, messages }) => { history.set(id, messages); if (id === cur) { later.msgs(); viSoon(id); } });
on('accounts', (s) => { accounts = s; later.top(); if ($('settings').open) { renderAcc(); renderNav(); } });
on('stats', (s) => { stats = s; later.top(); });
on('shops', (s) => { shops = s; renderShops(); });
on('alert', (a) => { alertInfo = a; repUi?.alert(); });
on('settings', (s) => { settings = s; syncSettings(); later.top(); later.chat(); });
on('ai', (s) => { ai = s; syncSettings(); later.top(); later.chat(); });
on('log', (e) => { if (e.kind === 'due') toast(e.text, 'bad'); log.unshift(e); log.length = Math.min(log.length, 200); if ($('log').open) renderLog(); });

function renderLog() { let day = new Date().toDateString(); $('logList').replaceChildren(...log.flatMap((e) => { const d = new Date(e.t), head = d.toDateString() !== day ? [h('li', { className: 'logDay', textContent: d.toLocaleDateString('vi', { weekday: 'long', day: '2-digit', month: '2-digit' }) })] : []; day = d.toDateString(); return [...head, h('li', { className: `k-${e.kind}` }, h('span', { className: 'muted', textContent: `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}` }), h('span', { textContent: e.text }))]; })); }
const options = (extra) => [...(extra ? [h('option', { value: '', textContent: extra })] : []), ...Object.entries(MODES).map(([value, textContent]) => h('option', { value, textContent }))];

const clearSearch = () => { $('q').value = ''; renderList(); };
$('q').oninput = renderList; $('qClear').onclick = () => { clearSearch(); $('q').focus(); };
$('q').onkeydown = (e) => { if (e.key === 'Escape') { clearSearch(); $('q').blur(); } }; $('shop').onchange = renderList;
$('back').onclick = () => { cur = ''; $('main').classList.remove('open'); renderList(); renderChat(); };
$('text').oninput = () => { typed.set(cur, $('text').value); if (!$('text').value.trim()) translated.delete(cur); renderChat(); };
$('pause').onclick = () => act(() => api('/api/settings', { paused: !settings.paused }));
// Server bản cũ chưa có công tắc từng bước thì tính như trước
const stepOn = (c) => !settings.stepModes || (!c.mine && (settings.stepModes[c.step] === 'auto' || (!c.step && c.status === 'waiting')));
const stepText = () => { if (!settings.stepModes) return 'AI sẽ trả lời thẳng khách mà không cần duyệt, kể cả tin về hoàn tiền và khiếu nại.'; const on = careUi?.names(settings.stepModes) || []; return on.length ? `AI sẽ trả lời thẳng khách ở các bước: ${on.join(', ')}. Bước khác vẫn chờ bạn duyệt.` : 'Chưa bước nào để AI tự làm nên mọi câu trả lời vẫn chờ bạn duyệt. Bật từng bước ở Cài đặt, mục Chế độ từng shop.'; };
const isPending = (c) => stepOn(c) && c.available && !c.draft?.photo && (['waiting', 'draft'].includes(c.status) || (c.status === 'human' && c.draft)) && Date.now() - (c.latest?.time || 0) * 1000 <= autoDays * 86400000;
const waitingIn = (ids) => [...convs.values()].filter((c) => ids.has(c.shopId) && isPending(c)).length;
const alsoAnswer = (n) => (n ? `\n\n${n} khách nhắn trong ${autoDays} ngày qua chưa được trả lời. AI sẽ gửi cho các khách này ngay.` : '');
const modeBar = segmented($('cMode'), [['off', 'Tắt'], ['draft', 'Chờ duyệt'], ['auto', 'Tự gửi']], async (m) => { const c = convs.get(cur); if (!c || m === modeOf(c)) return;
  const n = m === 'auto' ? waitingIn(new Set([c.shopId])) : 0;
  if (m === 'auto' && !await ask(`Bật Tự gửi cho ${c.shopName}?`, `${stepText()}${alsoAnswer(n)}`, n ? `Bật và gửi cho ${n} khách` : 'Bật Tự gửi')) return;
  act(async () => { await api('/api/settings', { shopModes: { [c.shopId]: m } });
    if (m === 'auto') toast(!autoDays ? 'Đã bật cho tin mới. Mở lại start.bat để AI trả lời cả khách đang chờ' : n ? `Đã bật Tự gửi. AI đang trả lời ${n} khách đang chờ` : 'Đã bật Tự gửi'); }); });
modeBar.tabs.forEach((b, i) => { b.title = ['AI không làm gì ở shop này', 'AI soạn nháp, bạn xem rồi bấm gửi', 'AI trả lời thẳng khách ở những bước bạn để AI tự làm, trừ tin có ảnh'][i]; });
$('viInfo').onclick = () => { viInfo = !viInfo; renderChat(); };
$('viToggle').onchange = () => { viOn = $('viToggle').checked; viPick.clear(); localStorage.setItem('vi', viOn ? '1' : '0'); renderVi(); renderMsgs(); loadVi(cur); };
async function writeFromIdea(id, src) {
  const shown = $('text').value; translating = true; renderChat();
  try {
    const r = await api(path(id, 'translate'), { text: src });
    if (id === cur ? $('text').value !== shown : (typed.get(id) ?? shown) !== shown) throw new Error('Bạn vừa sửa câu trả lời. Bấm soạn lại.'); // không ghi đè chữ đang gõ
    typed.set(id, r.text); translated.set(id, { src, ...r });
  } finally { translating = false; }
}
// Một nút cho cả hai: ô trống hoặc còn nguyên bản nháp thì AI tự soạn; bạn đã gõ ý thì AI viết ý đó bằng ngôn ngữ của khách
$('redo').onclick = () => { const id = cur, tr = translated.get(id), again = tr && $('text').value.trim() === tr.text;
  if (ownIdea() || again) return act(() => writeFromIdea(id, again ? tr.src : $('text').value.trim()));
  act(async () => { typed.delete(id); translated.delete(id); await api(path(id, 'draft'), {}); }); };
$('skip').onclick = () => { const id = cur; act(async () => { await api(path(id, 'dismiss'), {}); typed.delete(id); translated.delete(id); }); };
$('form').onsubmit = (e) => { e.preventDefault(); const id = cur, text = $('text').value; if (pending || $('send').disabled) return;
  act(async () => {
    try { await api(path(id, 'send'), { text }); }
    catch (err) { if (err.status !== 412 || !await ask('Vẫn gửi câu này?', `${err.message}.`, 'Vẫn gửi')) throw err; await api(path(id, 'send'), { text, force: true }); }
    typed.delete(id); translated.delete(id); toast('Đã gửi cho khách');
  }); };
$('text').onkeydown = (e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) $('form').requestSubmit(); };
$('logClose').onclick = () => $('log').close();
$('openLog').onclick = () => { renderLog(); $('log').showModal(); };
$('refresh').onclick = () => act(async () => { await api('/api/refresh', {}); toast('Đang sync TikTok, tin mới sẽ hiện sau khoảng nửa phút'); });
// ---- cài đặt: khung chung ----
let pane = 'ai';
const autoShops = () => shops.filter((s) => (settings.shopModes[s.id] || settings.defaultMode) === 'auto');
function showPane(p) {
  pane = p;
  for (const e of $('settings').querySelectorAll('.pane')) e.hidden = e.dataset.pane !== p;
  for (const b of $('settings').querySelectorAll('.setNav button')) b.setAttribute('aria-current', b.dataset.pane === p);
  if (p === 'ai' && view === 'live') loadLive();
}
function renderNav() {
  $('navAi').textContent = ai.ready ? ai.provider : 'Chưa kết nối';
  const own = Object.keys(settings.shopKnow || {}).length;
  $('navKnow').textContent = own ? `Chung và ${own} shop riêng` : settings.knowledge ? 'Chung cho mọi shop' : 'Chưa có';
  $('navAcc').textContent = accounts.list.find((a) => a.id === accounts.active)?.name || '';
  const n = autoShops().length; $('navMode').textContent = n ? `${n} shop tự gửi` : 'Không shop nào tự gửi';
}
// Dữ liệu đổi từ nơi khác (tab khác, ô chọn ở khung chat): cập nhật phần người dùng không đang sửa
function syncSettings() {
  if (!$('settings').open) return;
  renderNav(); renderAcc(); if (view !== 'edit' && !aiBusy) showAi(ai.ready && view !== 'choose' ? 'live' : 'choose');
  if (!(knowAt in knowEdits)) renderKnow();
  renderDirty();
}
function openSettings(p = 'ai', shop = '') {
  $('yieldBot').checked = settings.yieldBot !== false; knowEdits = {}; knowAt = shop; renderKnow(); $('debounce').value = settings.debounceSec;
  modeEdits = {}; $('modeQ').value = ''; $('modeOwn').checked = false; renderModes();
  renderAcc(); $('accToken').value = ''; renderNav(); aiSeq++; aiBusy = false; aiLock(false); showAi(ai.ready ? 'live' : 'choose'); $('settings').showModal(); showPane(p); renderDirty();
}
const knowDirty = () => Object.keys(knowEdits).length > 0 || Number($('debounce').value) !== settings.debounceSec;
const modeDirty = () => Object.keys(modeEdits).length > 0;
function renderDirty() {
  $('knowCount').textContent = `${$('knowledge').value.length.toLocaleString('vi')} / ${knowAt ? '10.000' : '30.000'} ký tự`;
  const k = Object.keys(knowEdits); $('knowSave').disabled = !knowDirty();
  $('knowState').textContent = !knowDirty() ? '' : k.length > 1 || (k.length && k[0] !== knowAt) ? `Chưa lưu: ${k.map((id) => (id ? shopName(id) : 'phần chung')).join(', ')}` : 'Có thay đổi chưa lưu';
  const n = Object.keys(modeEdits).length; $('modeSave').disabled = !n; $('modeState').textContent = n ? `${n} thay đổi chưa lưu` : '';
}
async function closeSettings() {
  if ((knowDirty() || modeDirty() || (view === 'edit' && $('aiKey').value)) && !await ask('Bỏ các thay đổi chưa lưu?', 'Những gì bạn vừa sửa trong Cài đặt sẽ mất.', 'Bỏ thay đổi', 'Sửa tiếp', true)) return;
  $('settings').close();
}
$('cKnow').onclick = () => { const c = convs.get(cur); if (c) { openSettings('know', c.shopId); $('knowledge').focus(); } };
$('openSettings').onclick = () => openSettings(); $('bannerAi').onclick = () => { openSettings('ai'); if (badKey()) openEdit(ai.active, true); };
$('setClose').onclick = closeSettings;
$('settings').addEventListener('cancel', (e) => { if (e.target === $('settings')) { e.preventDefault(); closeSettings(); } });
$('settings').addEventListener('close', () => { $('aiKey').value = ''; aiSeq++; });
for (const b of $('settings').querySelectorAll('.setNav button')) b.onclick = () => showPane(b.dataset.pane);

// ---- cài đặt: tài khoản TikCRM ----
let accBusy = '';
// Tài khoản vừa đổi: đóng mọi thứ đang mở của tài khoản cũ. Câu trả lời đang gõ vẫn giữ theo từng khách.
function leaveAccount() {
  const lost = $('settings').open && (knowDirty() || modeDirty()), to = accounts.list.find((a) => a.id === accounts.active)?.name;
  history.clear(); vi.clear(); products.clear(); cur = ''; closeMenu(); $('main').classList.remove('open'); $('q').value = ''; $('shop').value = '';
  if ($('ask').open) $('ask').close();
  knowEdits = {}; modeEdits = {}; knowAt = ''; if (lost) $('settings').close();
  toast(`Đã chuyển sang tài khoản ${to}${lost ? '. Thay đổi chưa lưu trong Cài đặt đã bị bỏ' : ''}`, lost ? 'warn' : 'ok');
}
function renderAcc() {
  $('accList').replaceChildren(...accounts.list.map((a) => {
    const on = a.id === accounts.active, use = h('button', { className: 'btn', type: 'button', disabled: !!accBusy, textContent: accBusy === a.id ? 'Đang chuyển' : 'Chuyển sang' }), del = h('button', { className: 'btn quiet', type: 'button', disabled: !!accBusy, textContent: 'Xóa' });
    use.onclick = () => accRun(a.id, () => api('/api/accounts/switch', { id: a.id }));
    del.onclick = async () => { if (await ask(`Xóa ${a.name} khỏi app?`, 'App xóa token đã lưu. Hội thoại và cài đặt của tài khoản này vẫn được giữ trên máy, thêm lại là có.', 'Xóa')) { try { await api('/api/accounts/remove', { id: a.id }); } catch (e) { toast(e.message, 'bad'); } } };
    return h('li', { className: 'accRow' }, avatar(a.name), h('span', { className: 'grow' }, h('b', { textContent: a.name }), h('span', { className: 'muted cut', textContent: a.email })), ...(on ? [h('span', { className: 'chip ok', textContent: 'Đang dùng' })] : [use, del]));
  }));
  $('accFollow').checked = !!accounts.follow; $('accFollow').disabled = $('accAdd').disabled = !!accBusy;
  const web = accounts.list.find((a) => a.id === accounts.web);
  $('accWeb').textContent = web ? `Trên web đang đăng nhập: ${web.name}.` : 'Chưa nhận được tài khoản từ trình duyệt. Cài tiện ích trong thư mục tien-ich, xem file HUONG-DAN.txt ở đó, rồi mở chat.tikcrm.net.';
}
async function accRun(key, fn) {
  if ((knowDirty() || modeDirty()) && !await ask('Bỏ các thay đổi chưa lưu?', 'Kiến thức hoặc chế độ shop bạn vừa sửa sẽ mất khi chuyển tài khoản.', 'Bỏ thay đổi', 'Sửa tiếp', true)) return renderAcc();
  accBusy = key; renderAcc();
  try { await fn(); return true; } catch (e) { toast(e.message, 'bad'); } finally { accBusy = ''; renderAcc(); }
}
$('accFollow').onchange = () => { const on = $('accFollow').checked; accRun('follow', () => api('/api/accounts/follow', { on })); };
$('accForm').onsubmit = async (e) => { e.preventDefault(); if (await accRun('add', () => api('/api/accounts/add', { token: $('accToken').value.trim() }))) $('accToken').value = ''; };
$('accBtn').onclick = () => openSettings('acc');

// ---- cài đặt: nhà cung cấp AI ----
// live = đang dùng một AI; choose = chọn hãng; edit = nhập key, model
let view = 'choose', aiBusy = false, aiSeq = 0, editing = null, newKey = false, lastTest = null, moreOpen = false;
let aiModels = [], typedModel = false, loadSeq = 0, loading = null, loadedFor = '', loadTimer = 0;
const liveModels = new Map(); // danh sách model của AI đang dùng, tải một lần cho mỗi hãng
const OTHER = '\u0001';
const provider = (id) => ai.providers.find((p) => p.id === id);
const clean = (u) => u.trim().replace(/\/+$/, '');
const sig = (d) => JSON.stringify([d.id, clean(d.baseUrl || ''), d.key || '', d.model]);
const liveData = () => ({ id: ai.active, baseUrl: provider(ai.active).baseUrl, key: '', model: ai.model });
const formData = () => ({ id: editing.id, baseUrl: $('aiUrl').value.trim(), key: newKey ? $('aiKey').value.trim() : '', newKey, model: (typedModel ? $('aiModelText').value : $('aiModel').value).trim() });

function result(kind, title, ...lines) {
  $('aiMsg').hidden = !title; $('aiMsg').className = `result ${kind || ''}`;
  $('aiMsg').replaceChildren(...(title ? [h('b', { textContent: title }), ...lines.filter(Boolean)] : []));
  if (title) $('aiMsg').scrollIntoView({ block: 'nearest' });
}
const quote = (label, text) => (text ? h('p', {}, h('span', { textContent: label }), text) : null);
const secs = (ms) => `${(ms / 1000).toFixed(1).replace('.', ',')} giây`;
function showTest(t) {
  if (t.ok) result('ok', `AI hoạt động, trả lời sau ${secs(t.ms)}`, quote('Khách hỏi thử', 'Hi! What sizes does this dress come in?'), quote('AI trả lời', t.reply), quote('Bản dịch', t.replyVi));
  else result('bad', 'AI chưa trả lời được', h('p', { textContent: t.error }), /hết lượt/.test(t.error) ? h('p', { textContent: 'Chờ một lúc rồi thử lại, hoặc đổi model hay hãng khác.' }) : null);
}
function aiLock(v) {
  for (const e of $('aiPane').querySelectorAll('button, input, select')) if (!['editBack', 'chooseBack'].includes(e.id)) e.disabled = v;
  $('aiPane').setAttribute('aria-busy', v); if (!v && view === 'edit' && editing) renderEdit();
}
// Chạy một việc với AI. Rời màn hình giữa chừng thì bỏ kết quả.
async function aiRun(text, fn) {
  if (aiBusy) return; aiBusy = true; const seq = ++aiSeq, t = Date.now(), mine = () => seq === aiSeq;
  const tick = () => { if (mine()) result('busy', `${text}${Date.now() - t > 2000 ? `, ${Math.round((Date.now() - t) / 1000)} giây` : ''}`); };
  aiLock(true); tick(); const timer = setInterval(tick, 1000);
  try { const done = await fn(); clearInterval(timer); if (mine()) { aiBusy = false; aiLock(false); result(); done?.(); } }
  catch (e) { clearInterval(timer); if (mine()) { aiBusy = false; aiLock(false); result('bad', 'Không thực hiện được', h('p', { textContent: e.message })); } }
}
async function runTest(d) { try { return { ok: true, at: Date.now(), ...(await api('/api/ai/test', d)) }; } catch (e) { return { ok: false, at: Date.now(), error: e.message }; } }

function showAi(v) {
  if (v !== view) result();
  view = v; $('aiLive').hidden = v !== 'live'; $('aiChoose').hidden = v !== 'choose'; $('aiForm').hidden = v !== 'edit';
  if (v === 'edit') $('aiFoot').before($('aiMsg')); else if (v === 'live') $('liveFoot').after($('aiMsg')); else $('aiPane').append($('aiMsg'));
  if (v === 'live') { renderLive(); loadLive(); } if (v === 'choose') renderChoose();
}
function leave(v) { aiSeq++; aiBusy = false; stopLoad(); aiLock(false); $('aiKey').value = ''; result(); showAi(v); }
// Một lần hỏi duy nhất trước khi AI hoặc model khác bắt đầu tự gửi cho khách
async function okForAuto(d) {
  const n = autoShops().length;
  return !n || (d.id === ai.active && d.model === ai.model) || ask('Dùng AI này để tự gửi?', `${n} shop đang ở chế độ Tự gửi. ${provider(d.id).name}, model ${d.model}, sẽ trả lời khách của các shop đó mà không cần duyệt.`, 'Dùng AI này');
}
function fillModels(sel, models, value, other) {
  const groups = new Map(); models.slice(0, 1000).forEach((m) => groups.set(m.group, [...(groups.get(m.group) || []), m]));
  const opt = (m) => h('option', { value: m.id, textContent: m.id });
  sel.replaceChildren(...(value && !models.some((m) => m.id === value) ? [opt({ id: value })] : []), ...(value ? [] : [h('option', { value: '', textContent: models.length ? 'Chọn model' : 'Chưa có danh sách' })]),
    ...(groups.size > 1 ? [...groups].map(([g, ms]) => { const o = h('optgroup', { label: g }); o.append(...ms.map(opt)); return o; }) : models.map(opt)), ...(other ? [h('option', { value: OTHER, textContent: 'Nhập tên model khác' })] : []));
  sel.value = value || '';
}

// Đang dùng
async function loadLive() {
  const id = ai.active; if (!$('settings').open || pane !== 'ai' || !id || id === 'demo' || liveModels.has(id)) return;
  liveModels.set(id, []);
  try { liveModels.set(id, (await api('/api/ai/models', liveData())).models); if (view === 'live' && ai.active === id && !aiBusy) renderLive(); } catch { liveModels.delete(id); } // vẫn dùng được model đang lưu
}
function renderLive() {
  const p = provider(ai.active), t = lastTest?.sig === sig(liveData()) ? lastTest : null, bad = ai.fault?.text || (t && !t.ok);
  if (ai.fault && $('aiMsg').classList.contains('ok')) result(); // kết quả tốt lúc trước không còn đúng
  $('liveName').textContent = p.name;
  $('liveChip').textContent = bad ? 'Có lỗi' : t ? `Hoạt động, ${secs(t.ms)}` : 'Đang dùng'; $('liveChip').className = `chip ${bad ? 'bad' : t ? 'ok' : 'info'}`;
  $('liveFault').hidden = !ai.fault; $('liveFault').textContent = ai.fault ? `${ai.fault.text}. Lỗi từ ${when(ai.fault.at / 1000)}.` : '';
  $('liveModelLabel').textContent = p.id === 'omniroute' ? 'Combo hoặc model' : 'Model';
  fillModels($('liveModel'), liveModels.get(p.id) || [], ai.model, p.id !== 'demo'); $('liveModel').disabled = aiBusy || p.id === 'demo';
  const saved = ai.providers.filter((x) => x.saved && x.id !== 'demo').sort((a, b) => (b.id === ai.active) - (a.id === ai.active));
  $('keyBox').hidden = !saved.length;
  $('keyList').replaceChildren(...saved.map((x) => {
    const on = x.id === ai.active, btn = (text, fn, label) => { const b = h('button', { type: 'button', className: 'btn quiet', textContent: text, onclick: fn, disabled: aiBusy }); b.setAttribute('aria-label', `${label} ${x.name}`); return b; };
    return h('li', { className: 'accRow' }, h('span', { className: 'grow' }, h('b', { textContent: x.name }), h('span', { className: 'muted cut', textContent: `${x.hasKey ? `Key ${x.tail ? `••••${x.tail}` : 'đã lưu'}` : 'Không dùng key'}, ${x.model}` })),
      ...(on ? [h('span', { className: `chip ${ai.fault ? 'bad' : 'ok'}`, textContent: 'Đang dùng' })] : [btn('Dùng', () => useAi({ id: x.id, baseUrl: x.baseUrl, model: x.model }), 'Dùng')]), btn('Sửa', () => openEdit(x.id), 'Sửa'), btn('Xóa', () => forget(x), 'Xóa key'));
  }));
}
// Đổi sang AI hoặc model đã có key: lưu ngay, rồi hỏi thử một câu để biết có chạy không
async function useAi(d) {
  if (aiBusy || !await okForAuto(d)) return renderLive();
  aiRun('Đang chuyển', async () => { ai = await api('/api/ai/save', d); later.top(); later.chat(); return () => { renderNav(); showAi('live'); testLive(); }; });
}
function testLive() { const d = liveData(); aiRun(`Đang chờ ${ai.provider} trả lời câu hỏi thử`, async () => { const t = await runTest(d); lastTest = { ...t, sig: sig(d) }; return () => { showAi('live'); showTest(t); }; }); }
async function forget(p) {
  const on = p.id === ai.active;
  if (!await ask(`Xóa key ${p.name}?`, on ? 'Đây là AI đang dùng. AI sẽ ngừng soạn tin cho tới khi bạn chọn AI khác.' : 'Key và model đã lưu của hãng này sẽ bị xóa khỏi máy.', 'Xóa key', 'Giữ lại', true)) return;
  aiRun('Đang xóa key', async () => { ai = await api('/api/ai/forget', { id: p.id }); liveModels.delete(p.id); if (on) lastTest = null; later.top(); later.chat(); return () => { renderNav(); showAi(ai.ready ? 'live' : 'choose'); toast(`Đã xóa key ${p.name}`); }; });
}
$('liveModel').onchange = () => { const v = $('liveModel').value; if (v === OTHER) { openEdit(ai.active); typeModel(); return; } useAi({ ...liveData(), model: v }); };
$('liveTest').onclick = testLive; $('liveAdd').onclick = () => { moreOpen = false; showAi('choose'); };

// Chọn hãng
function renderChoose() {
  $('chooseTitle').textContent = ai.ready ? 'Chọn hãng AI khác' : 'Chọn hãng AI';
  $('chooseText').textContent = ai.ready ? `${ai.provider} vẫn được dùng cho tới khi bạn kết nối xong hãng mới.` : 'Chọn nơi bạn đã có API key. Key chỉ lưu trên máy này.';
  $('chooseFoot').hidden = !ai.ready;
  const about = (p) => ({ openrouter: 'Nhiều hãng qua một key', omniroute: 'Dùng combo bạn đã tạo', ollama: 'Không cần key', custom: 'Tự nhập địa chỉ API', demo: 'Chỉ có ở bản demo' }[p.id] || 'Cần API key');
  const tile = (p) => { const using = p.id === ai.active;
    return h('button', { type: 'button', className: 'tile', onclick: () => (using ? leave('live') : openEdit(p.id)) }, h('b', { textContent: p.name }), h('span', { className: 'muted', textContent: about(p) }),
      using ? h('span', { className: 'chip info', textContent: 'Đang dùng' }) : p.saved ? h('span', { className: 'chip ok', textContent: p.hasKey ? 'Đã lưu key' : 'Đã lưu' }) : ''); };
  const saved = ai.providers.filter((p) => p.saved && p.id !== 'demo'), list = (g) => ai.providers.filter((p) => (g === 'saved' ? saved.includes(p) : p.group === g && !saved.includes(p)));
  const part = (g, label) => (list(g).length ? [h('h4', { className: 'aiGroup', textContent: label }), h('div', { className: 'tiles' }, ...list(g).map(tile))] : []);
  const [top, ...rest] = Object.entries(ai.groups || {});
  $('aiTiles').replaceChildren(...part('saved', 'Đã lưu'), ...part(...top), ...(moreOpen ? rest.flatMap((g) => part(...g)) : []));
  $('chooseMore').hidden = moreOpen;
}
$('chooseMore').onclick = () => { moreOpen = true; const n = $('aiTiles').querySelectorAll('.tile').length; renderChoose(); $('aiTiles').querySelectorAll('.tile')[n]?.focus(); };
$('chooseBack').onclick = () => leave('live');

// Nhập key
function openEdit(id, changeKey = false) {
  const p = editing = provider(id), combo = id === 'omniroute';
  $('editTitle').textContent = p.saved ? `Sửa ${p.name}` : `Kết nối ${p.name}`; $('aiNote').textContent = p.note; $('aiNote').hidden = !p.note;
  $('aiUrl').value = p.baseUrl; $('aiUrlRow').hidden = !p.editable; $('aiKey').value = ''; hideKey(); newKey = !p.hasKey;
  $('aiModelLabel').textContent = combo ? 'Combo hoặc model' : 'Model'; typedModel = false; $('aiModelText').value = '';
  $('aiKeyLabel').textContent = p.keyless ? 'API key (không bắt buộc)' : 'API key'; $('aiKey').placeholder = p.keyless ? 'Để trống nếu dịch vụ không yêu cầu' : 'Dán key vào đây';
  $('aiKeyLink').hidden = !p.keyUrl; if (p.keyUrl) { $('aiKeyLink').href = p.keyUrl; $('aiKeyLink').textContent = combo ? 'Mở OmniRoute' : 'Lấy key'; }
  $('keyTail').textContent = p.tail ? `Đã lưu key ••••${p.tail}` : 'Đã lưu key';
  stopLoad(); aiModels = []; loadedFor = ''; $('aiSkip').hidden = true; showAi('edit'); result(); fillModels($('aiModel'), [], p.saved ? p.model : '', true); renderEdit(); say('');
  if (p.hasKey && !changeKey) loadModels(); else if (p.keyless && !p.hasKey) loadModels();
  if (changeKey && p.hasKey) { newKey = true; renderEdit(); }
  (p.editable && !p.baseUrl ? $('aiUrl') : newKey ? $('aiKey') : $('aiModel')).focus();
}
const say = (text, bad) => { $('aiHint').textContent = text; $('aiHint').classList.toggle('bad', !!bad); };
function renderEdit() {
  const p = editing;
  if (p.hasKey && p.editable && clean($('aiUrl').value) !== clean(p.baseUrl)) newKey = true; // key cũ không được mang sang địa chỉ mới
  if (p.id === 'omniroute') { const u = $('aiUrl').value.trim(), m = /^(https?:\/\/)?([\w.-]+(:\d+)?)/i.exec(u); $('aiKeyLink').href = m ? `${m[1] || 'http://'}${m[2]}/dashboard` : p.keyUrl; }
  $('keySaved').hidden = newKey; $('keyEdit').hidden = !newKey; $('aiModelText').hidden = !typedModel; $('aiModel').value = typedModel ? OTHER : $('aiModel').value;
}
const connSig = (d) => JSON.stringify([d.id, clean(d.baseUrl), d.key, d.newKey]);
const canLoad = (d) => (!editing.editable || !!d.baseUrl) && (editing.keyless || !d.newKey || d.key.length >= 8);
function stopLoad() { clearTimeout(loadTimer); loadSeq++; loading = null; $('aiReload').disabled = false; }
// Dán key xong là tự tải model. Sửa key hay địa chỉ thì tải lại.
function loadModels() {
  stopLoad(); const d = formData(), seq = loadSeq; if (!canLoad(d) || loadedFor === connSig(d)) return;
  say('Đang kiểm tra key và tải model'); $('aiReload').disabled = true;
  loading = (async () => {
    try {
      const { models, suggest } = await api('/api/ai/models', d); if (seq !== loadSeq) return;
      aiModels = models; loadedFor = connSig(d); const kept = typedModel ? '' : $('aiModel').value, value = models.some((m) => m.id === kept) ? kept : suggest || '';
      const typed = typedModel && $('aiModelText').value.trim();
      if (!typed || models.some((m) => m.id === typed)) { typedModel = false; fillModels($('aiModel'), models, typed || value, true); renderEdit(); } // có danh sách thì về ô chọn, trừ khi đã gõ một tên lạ
      say(!models.length ? 'Hãng không trả về model nào. Chọn "Nhập tên model khác" để tự gõ.' : value ? `Có ${models.length} model, đã chọn sẵn ${value}.` : `Có ${models.length} model. Chọn một model để dùng.`);
    } catch (e) { if (seq !== loadSeq) return; say(e.message, true); }
    finally { if (seq === loadSeq) { loading = null; $('aiReload').disabled = false; } }
  })();
}
function typeModel(focus = true) { typedModel = true; if (!$('aiModelText').value && editing.saved) $('aiModelText').value = editing.model; if (![...$('aiModel').options].some((o) => o.value === OTHER)) fillModels($('aiModel'), aiModels, '', true); renderEdit(); if (focus) $('aiModelText').focus(); }
function hideKey() { $('aiKey').type = 'password'; $('keyShow').textContent = 'Hiện'; $('keyShow').setAttribute('aria-pressed', 'false'); }
const edited = () => { if (!aiBusy) result(); $('aiSkip').hidden = true; renderEdit(); };
const reload = (ms) => { edited(); stopLoad(); say(''); loadTimer = setTimeout(loadModels, ms); };
$('aiReload').onclick = () => { loadedFor = ''; if (canLoad(formData())) return loadModels(); say(formData().baseUrl || !editing.editable ? 'Chưa dán key.' : 'Chưa nhập địa chỉ API.', true); };
$('aiKey').oninput = () => reload(500); $('aiUrl').oninput = edited; $('aiUrl').onchange = () => reload(0);
$('aiModel').onchange = () => { if ($('aiModel').value === OTHER) typeModel(); else typedModel = false; edited(); };
$('aiModelText').oninput = edited;
$('keyShow').onclick = () => { const show = $('aiKey').type === 'password'; hideKey(); if (show) { $('aiKey').type = 'text'; $('keyShow').textContent = 'Ẩn'; $('keyShow').setAttribute('aria-pressed', 'true'); } };
$('keyChange').onclick = () => { newKey = true; edited(); say(''); $('aiKey').focus(); };
function saveAi(d, tested) {
  aiRun('Đang lưu', async () => {
    ai = await api('/api/ai/save', d); liveModels.set(d.id, aiModels); later.top(); later.chat(); // đã lưu thì cập nhật, kể cả khi đã rời màn hình
    if (tested) lastTest = { ...tested, sig: sig(liveData()) };
    return () => { $('aiKey').value = ''; renderNav(); showAi('live'); if (tested) showTest(tested); toast(`Đã kết nối. Tin tiếp theo sẽ dùng ${ai.provider}.`); };
  });
}
$('aiForm').onsubmit = async (e) => { e.preventDefault(); if (aiBusy) return;
  const stop = (text, el) => { say(text, true); el.focus(); };
  if (editing.editable && !formData().baseUrl) return stop('Chưa nhập địa chỉ API.', $('aiUrl'));
  if (!editing.keyless && newKey && !$('aiKey').value.trim()) return stop('Chưa dán key.', $('aiKey'));
  if (!typedModel) { if (!loading) loadModels(); await loading; } if (view !== 'edit' || aiBusy) return;
  const d = formData(); if (!d.model || d.model === OTHER) { if (!$('aiHint').classList.contains('bad')) stop('Chưa chọn model.', typedModel ? $('aiModelText') : $('aiModel')); return; }
  aiRun(`Đang chờ ${editing.name} trả lời câu hỏi thử`, async () => { const t = await runTest(d);
    return async () => { if (!t.ok) { showTest(t); $('aiSkip').hidden = false; return; } if (await okForAuto(d)) saveAi(d, t); }; });
};
$('aiSkip').onclick = async () => { const d = formData(); if (await okForAuto(d)) saveAi(d); };
$('editBack').onclick = () => leave(ai.ready && editing.saved ? 'live' : 'choose');

// ---- cài đặt: kiến thức ----
let knowEdits = {}, knowAt = ''; // phần chưa lưu theo id shop; '' là phần chung cho mọi shop
const shopName = (id) => shops.find((s) => s.id === id)?.name || id;
const knowSaved = (id) => (id ? settings.shopKnow?.[id] : settings.knowledge) || '';
function renderKnow() {
  const opt = (s) => h('option', { value: s.id, textContent: s.name }), has = (s) => !!knowSaved(s.id);
  const group = (label, list) => (list.length ? [h('optgroup', { label }, ...list.map(opt))] : []);
  $('knowShop').replaceChildren(opt({ id: '', name: 'Chung cho mọi shop' }), ...group('Đã có kiến thức riêng', shops.filter(has)), ...group('Chưa có kiến thức riêng', shops.filter((s) => !has(s))));
  $('knowGet').hidden = !knowAt; $('knowShop').value = knowAt; $('knowledge').maxLength = knowAt ? 10000 : 30000; $('knowledge').value = knowEdits[knowAt] ?? knowSaved(knowAt);
  $('knowHint').textContent = knowAt ? 'AI đọc cả phần chung và phần này. Chỗ nào khác nhau thì theo phần này. Để trống thì shop chỉ dùng phần chung.' : 'Dùng cho tất cả shop. Thông tin sản phẩm của từng shop nên ghi ở phần riêng của shop đó.';
  $('knowledge').placeholder = knowAt ? 'Ví dụ: shop bán gì, chất liệu, bảng size hoặc cách dùng, chính sách khác với phần chung.' : 'Ví dụ: thời gian xử lý đơn, chính sách đổi trả, giọng văn.';
}
$('knowPull').onclick = async () => {
  const id = knowAt, b = $('knowPull'), label = b.textContent; b.disabled = true; b.textContent = 'Đang đọc, có thể mất nửa phút';
  try {
    const r = await api('/api/shop-products', { shopId: id }); if (!$('settings').open) return;
    const old = knowEdits[id] ?? knowSaved(id), fresh = r.products.filter((p) => !old.includes(p.title)); let text = old.trimEnd(), n = 0;
    for (const p of fresh) { const next = `${text}${text ? '\n' : ''}${n || /^PRODUCTS/m.test(text) ? '' : `${text ? '\n' : ''}PRODUCTS (from the TikTok listings)\n`}${p.text}`; if (next.length > 10000) break; text = next; n++; }
    if (n) { knowEdits[id] = text; if (knowAt === id) $('knowledge').value = text; }
    const img = fresh.slice(0, n).filter((p) => p.sizeImage).length;
    toast(n ? `Đã thêm ${n} sản phẩm cho ${shopName(id)}. Đọc lại rồi bấm Lưu.${img ? ` ${img} sản phẩm có bảng size dạng ảnh, AI tự đọc khi khách hỏi size.` : ''}`
      : fresh.length ? 'Ô kiến thức đã đầy, không thêm được sản phẩm' : r.products.length ? 'Các sản phẩm khách hỏi đã có sẵn trong kiến thức' : 'Chưa thấy khách nào hỏi hoặc mua sản phẩm cụ thể ở shop này', n ? undefined : 'warn');
  } catch (e) { toast(e.status === 404 && /thấy$/.test(e.message) ? 'Tắt rồi mở lại start.bat để dùng nút này' : e.message, 'bad'); }
  finally { b.disabled = false; b.textContent = label; renderDirty(); }
};
$('knowShop').onchange = () => { knowAt = $('knowShop').value; renderKnow(); renderDirty(); };
$('knowledge').oninput = () => { const v = $('knowledge').value; if (v === knowSaved(knowAt)) delete knowEdits[knowAt]; else knowEdits[knowAt] = v; renderDirty(); }; $('debounce').oninput = renderDirty;
$('knowForm').onsubmit = async (e) => { e.preventDefault(); $('knowSave').disabled = true;
  const { '': all, ...own } = knowEdits, sent = { ...knowEdits };
  try {
    settings = await api('/api/settings', { ...(all !== undefined && { knowledge: all }), ...(Object.keys(own).length && { shopKnow: own }), debounceSec: Number($('debounce').value) });
    if (Object.entries(own).some(([id, t]) => t.trim() && !settings.shopKnow?.[id])) throw new Error('Chưa lưu được kiến thức shop. Tắt rồi mở lại start.bat, sau đó lưu lại');
    for (const id in sent) if (knowEdits[id] === sent[id]) delete knowEdits[id];
    $('debounce').value = settings.debounceSec; renderKnow(); renderNav(); renderChat(); toast('Đã lưu. AI dùng từ câu soạn tiếp theo');
  }
  catch (err) { toast(err.message, 'bad'); } renderDirty(); };

// ---- cài đặt: chế độ từng shop ----
let modeEdits = {}; // chỉ giữ phần đã đổi; '*' là mặc định
function modeRow(id, name, saved, extra) {
  const s = h('select', {}, ...options(extra)); s.value = modeEdits[id] ?? saved; const r = h('label', { className: 'modeRow' }, h('span', { textContent: name }), s);
  const paint = () => r.classList.toggle('auto', s.value === 'auto'); paint();
  s.onchange = () => { if (s.value === saved) delete modeEdits[id]; else modeEdits[id] = s.value; paint(); renderDirty(); }; return r;
}
function renderModes() {
  careUi?.steps();
  const q = $('modeQ').value.trim().toLowerCase(), own = $('modeOwn').checked;
  $('modeDefault').replaceChildren(modeRow('*', 'Mặc định cho mọi shop', settings.defaultMode));
  const list = shops.filter((s) => s.name.toLowerCase().includes(q) && (!own || (modeEdits[s.id] ?? settings.shopModes[s.id])));
  $('modes').replaceChildren(...(list.length ? list.map((s) => modeRow(s.id, s.name, settings.shopModes[s.id] || '', 'Theo mặc định')) : [h('p', { className: 'none', textContent: 'Không có shop phù hợp.' })]));
}
$('yieldBot').onchange = async () => { const on = $('yieldBot').checked; try { settings = await api('/api/settings', { yieldBot: on }); toast(on ? 'App sẽ nhường khách bot đã trả lời' : 'App sẽ soạn cho mọi khách, kể cả khi bot đã trả lời'); } catch (e) { $('yieldBot').checked = !on; toast(e.message, 'bad'); } };
$('modeQ').oninput = renderModes; $('modeOwn').onchange = renderModes;
$('modeQ').onkeydown = (e) => { if (e.key === 'Enter') e.preventDefault(); };
$('modeForm').onsubmit = async (e) => { e.preventDefault(); const { '*': defaultMode, ...rest } = modeEdits;
  const after = (id) => (rest[id] ?? settings.shopModes[id]) || defaultMode || settings.defaultMode, was = new Set(autoShops().map((s) => s.id));
  const added = new Set(shops.filter((s) => after(s.id) === 'auto' && !was.has(s.id)).map((s) => s.id)), add = added.size, n = waitingIn(added);
  if ((add || (defaultMode === 'auto')) && !await ask(add ? `Bật Tự gửi cho thêm ${add} shop?` : 'Đặt Tự gửi làm mặc định?', `${stepText()}${alsoAnswer(n)}`, n ? `Bật và gửi cho ${n} khách` : 'Bật Tự gửi')) return;
  $('modeSave').disabled = true;
  try { settings = await api('/api/settings', { ...(defaultMode && { defaultMode }), shopModes: Object.fromEntries(Object.entries(rest).map(([k, v]) => [k, v || null])) }); modeEdits = {}; renderModes(); renderNav(); renderChat(); toast('Đã lưu chế độ shop'); }
  catch (err) { toast(err.message, 'bad'); } renderDirty(); };

// Kế hoạch chăm sóc khách. Tải riêng: server bản cũ chưa có file này thì app vẫn chạy.
import('/care.js').then((m) => { careUi = m.start({ h, svg, convs, toast, ask, api, path, open, act, modeOf, when, settings: () => settings, autoDays: () => autoDays, reasons: () => reasons, situations: () => situations, ready: () => ai.ready, autoShops: () => autoShops().length,
  orderStatus: (s) => ORDER_STATUS[s] || s, returnStatus: (s) => RETURN_STATUS[s] || s, saved: (s) => { settings = s; renderChat(); }, redraw: () => { later.list(); if (cur) later.chat(); },
  write: (id, text) => { if (cur !== id) open(id); act(() => writeFromIdea(id, text)); } }); renderList(); renderChat(); }).catch((e) => console.warn('Chưa có phần kế hoạch chăm sóc. Mở lại start.bat', e));

// Báo cáo và báo ra điện thoại. Tải riêng, cùng lý do như trên.
import('/report.js').then((m) => { repUi = m.start({ h, api, toast, ask, alert: () => alertInfo, setAlert: (a) => { alertInfo = a; } }); }).catch((e) => console.warn('Chưa có phần báo cáo. Mở lại start.bat', e));

// Tooltip, danh sách xổ, hướng dẫn. Tải riêng để thiếu file này thì app vẫn chạy.
import('/ui.js').then((ui) => ui.start({ open, close: () => $('back').click(), current: () => (convs.has(cur) ? cur : ''), first: () => (nextTodo()[0] || convs.values().next().value)?.id, settings: openSettings,
  status: ['waiting', 'thinking', 'draft', 'human', 'sent', 'error', 'idle'].map((k) => [...STATUS[k], STATUS_TIP[k]]), sender: Object.keys(SENDER).map((k) => [SENDER[k][0], SENDER_TIP[k]]),
  start: () => { const own = Object.keys(settings.shopKnow || {}).length, auto = autoShops().length; return [
    [ai.ready && !ai.fault, 'Nối AI', ai.ready ? ai.provider : 'Chọn hãng rồi dán key', 'ai'],
    [!!(settings.knowledge || own), 'Nhập kiến thức cho AI', settings.knowledge || own ? 'Đã có, sửa lúc nào cũng được' : 'Chính sách, size, giao hàng, câu hay gặp', 'know'],
    [Object.keys(settings.shopModes || {}).length > 0, 'Chọn chế độ từng shop', auto ? `${auto} shop đang Tự gửi` : 'Mọi shop đang chờ bạn duyệt', 'mode']]; } })).catch((e) => console.warn('Không tải được phần hướng dẫn', e));
