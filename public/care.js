// Kế hoạch chăm sóc khách trên giao diện: việc hôm nay, dải trên đoạn chat, ca sự cố, công tắc từng bước.
const $ = (id) => document.getElementById(id);
const DAY = 86400, HOUR = 3600;
const STEPS = {
  1: ['Hỏi trước khi mua', 'Tư vấn size, chất liệu, màu. Gọi bạn khi shop chưa có thông tin.'],
  2: ['Vừa đặt hàng', 'Trả lời về đơn mới đặt. Hủy đơn và đổi địa chỉ vẫn cần bạn làm trên TikCRM.'],
  3: ['Chờ giao hàng', 'Báo vị trí mới nhất và ngày dự kiến.'],
  4: ['Đã nhận được hàng', 'Cảm ơn, hỏi rõ vấn đề. Báo lỗi thì chuyển sang bước 5.'],
  5: ['Có sự cố', 'Xin lỗi, hỏi thêm, báo shop đang xem xét. Hoàn tiền vẫn do bạn quyết.'],
  6: ['Sau khi xử lý', 'Trả lời khách trong 14 ngày sau khi đóng ca.'] };
const HINT = {
  'Khiếu nại nghiêm trọng': 'Chuyển quản lý trong ngày. Không tranh luận, không hứa bồi thường trong chat.', 'Liên quan sức khỏe': 'Chuyển quản lý ngay. Khuyên khách ngừng dùng sản phẩm.',
  'Hàng lỗi, sai hàng': 'Xin ảnh món hàng và nhãn gói hàng, rồi quyết hướng xử lý.', 'Chưa nhận được hàng': 'Xem hành trình đơn. Nếu ghi đã giao, nhờ khách xem hộp thư, hiên nhà và hỏi hàng xóm.',
  'Hoàn tiền, đổi trả': 'Xem khách đã gửi yêu cầu trên TikTok Shop chưa và hạn shop phải phản hồi, rồi quyết trên TikCRM.', 'Hủy đơn': 'Xem đơn đã gửi đi chưa rồi quyết trên TikCRM.', 'Đổi địa chỉ': 'Xem đơn đã gửi đi chưa. Không nhắc lại địa chỉ trong chat.',
  'Sai size': 'Hỏi size đã nhận và chỗ chật hoặc rộng, so với bảng size.', 'Giao chậm': 'Xem lần quét mới nhất và báo khách tình trạng thật.',
  'Việc về đơn hàng': 'Kiểm tra đơn trên TikCRM hoặc hỏi kho, rồi báo kết quả cho khách.', 'Cần bổ sung thông tin': 'Tìm thông tin khách hỏi, thêm vào Kiến thức để lần sau AI tự trả lời, rồi báo khách.', 'Cần quản lý trả lời': 'Quản lý xem và quyết cách trả lời.' };
const NUDGE = 'Chào bạn, shop nhắn lại vì vẫn đang chờ thông tin đã hỏi ở tin trước để xử lý tiếp. Khi nào tiện bạn gửi giúp shop nhé.';
const now = () => Date.now() / 1000;
const span = (s) => (s < HOUR ? `${Math.max(1, Math.floor(s / 60))} phút` : s < 2 * DAY ? `${Math.floor(s / HOUR)} giờ` : `${Math.floor(s / DAY)} ngày`);

export function start(app) {
  const { h, svg } = app, on = () => !!app.settings().stepModes; // server bản cũ chưa có phần này
  const waiting = (c) => !!c.since && c.available && !['idle', 'sent'].includes(c.status);
  const live = (c) => (c.case && !c.case.closedAt ? c.case : null);
  const old = (c) => now() - c.since > (app.autoDays() || 7) * DAY;
  // [chữ, màu, còn bao nhiêu giây]
  function due(c) { if (!waiting(c)) return null; const left = c.since + DAY - now(); return left <= 0 ? [`Quá ${span(-left)}`, 'bad', left] : [`Còn ${span(left)}`, left < 6 * HOUR ? 'warn' : '', left]; }
  const DUE_TIP = 'Tính 24 giờ từ tin đầu tiên của khách chưa được trả lời';
  // Shop đã hỏi khách, hơn 24 giờ khách chưa trả lời. Mỗi ca chỉ nhắc một lần, quá 7 ngày thì nên đóng.
  const quiet = (c) => (live(c) && c.asked && !waiting(c) ? now() - c.asked : 0);
  const nudge = (c) => quiet(c) > DAY && quiet(c) <= 7 * DAY && c.nudged !== c.case.at, silent = (c) => quiet(c) > 7 * DAY;
  const stale = (k) => now() - k.seen > DAY;
  const listChip = (c) => { const d = on() && due(c); return d && d[1] && !old(c) ? h('span', { className: `chip ${d[1]}`, textContent: d[0], title: DUE_TIP }) : null; };

  // ---- việc hôm nay ----
  function groups() {
    const every = [...app.convs.values()], hot = every.filter((c) => live(c)?.urgent), all = every.filter((c) => !live(c)?.urgent), open = all.filter((c) => live(c) && !nudge(c) && !silent(c)), wait = all.filter(waiting).sort((a, b) => a.since - b.since), fresh = wait.filter((c) => !old(c));
    const left = (c) => due(c)[2];
    return [
      ['Rất gấp', 'Sức khỏe, khiếu nại nặng, gói rỗng, tài khoản bị lấy', hot.sort((a, b) => a.case.at - b.case.at)],
      ['Đã quá 24 giờ', 'Trả lời ngay, khách chờ lâu nhất ở trên', fresh.filter((c) => left(c) <= 0)],
      ['Còn dưới 6 giờ', '', fresh.filter((c) => left(c) > 0 && left(c) < 6 * HOUR)],
      ['Ca cần cập nhật', 'Hơn 24 giờ shop chưa nhắn khách hoặc ghi chú', open.filter((c) => !waiting(c) && !c.asked && stale(c.case)).sort((a, b) => a.case.seen - b.case.seen)],
      ['Khách im lặng', 'Shop hỏi hơn 24 giờ mà khách chưa trả lời. Mỗi ca chỉ nhắc một lần', all.filter(nudge).sort((a, b) => a.asked - b.asked)],
      ['Nên đóng ca', 'Khách im lặng hơn 7 ngày', all.filter(silent).sort((a, b) => a.asked - b.asked)],
      ['Còn trong hạn', '', fresh.filter((c) => left(c) >= 6 * HOUR)],
      ['Ca khác đang mở', '', open.filter((c) => !waiting(c) && (c.asked || !stale(c.case)))],
      ['Khách cũ chưa trả lời', `Nhắn cách đây hơn ${app.autoDays() || 7} ngày, AI không tự soạn`, wait.filter(old), true]];
  }
  function row(c) {
    const d = due(c), k = live(c);
    const act = nudge(c) && app.ready() && c.available ? h('button', { type: 'button', className: 'btn soft jobAct', textContent: 'Soạn tin nhắc', title: 'AI viết tin nhắc bằng ngôn ngữ của khách. Bạn xem lại rồi mới gửi', onclick: () => { $('today').close(); app.write(c.id, NUDGE); } })
      : silent(c) ? h('button', { type: 'button', className: 'btn jobAct', textContent: 'Xem và đóng ca', onclick: () => openCase(c.id) }) : null;
    return h('li', { className: act ? 'jobPair' : '' }, h('button', { type: 'button', className: 'jobRow', onclick: () => { $('today').close(); app.open(c.id); } },
      h('span', { className: 'jobMain' }, h('b', { textContent: c.buyer.name || 'Khách' }), h('span', { className: 'cut', textContent: k ? k.want || k.notes.at(-1)?.text || c.latest?.text || '' : c.latest?.text || '' }), h('span', { className: 'muted', textContent: [c.shopName, c.step && STEPS[c.step][0], c.mine && 'Bạn tự xử lý'].filter(Boolean).join(' · ') })),
      h('span', { className: 'jobTags' }, d ? h('span', { className: `chip ${d[1]}`, textContent: d[0] }) : null, k ? h('span', { className: 'chip info', textContent: k.reason }) : null, k && !d ? h('small', { className: 'muted', textContent: quiet(c) > DAY ? `Im lặng ${span(quiet(c))}` : `Mở ${span(now() - k.at)}` }) : null)), act);
  }
  function renderToday() {
    const list = groups().filter((g) => g[2].length);
    $('todayList').replaceChildren(...(list.length ? list.map(([name, note, items, folded]) => { const body = h('ul', {}, ...items.slice(0, 200).map(row)), head = [h('b', { textContent: name }), h('span', { className: 'num', textContent: items.length }), note ? h('small', { className: 'muted', textContent: note }) : null];
      return folded ? h('details', { className: 'jobs' }, h('summary', {}, ...head), body) : h('section', { className: 'jobs' }, h('h3', {}, ...head), body); }) : [h('p', { className: 'none', textContent: 'Không còn khách nào chờ và không có ca nào đang mở.' })]));
  }
  function refresh() {
    $('openToday').hidden = !on(); if (!on()) return;
    const [hot, late, soon, cases, still] = groups().map((g) => g[2].length), n = hot + late + soon + cases + still;
    $('todayCount').hidden = !n; $('todayCount').textContent = n; $('todayCount').className = `num ${late || hot ? 'bad' : ''}`;
    $('openToday').title = n ? `${hot ? `${hot} ca rất gấp, ` : ''}${late} khách quá 24 giờ, ${soon} khách sắp quá hạn, ${cases} ca cần cập nhật${still ? `, ${still} khách im lặng cần nhắc` : ''}` : 'Khách sắp quá 24 giờ và các ca sự cố chưa xong';
    if ($('today').open && !$('today').querySelector('details[open]')) renderToday();
  }
  $('openToday').onclick = () => { renderToday(); $('today').showModal(); }; $('todayClose').onclick = () => $('today').close();

  // ---- dải trên đoạn chat ----
  const sit = (code) => (app.situations()[code] ? { code, ...app.situations()[code] } : null);
  const send = (id, body) => app.act(() => app.api(app.path(id, 'care'), body));
  function chat(c) {
    const box = $('care'); box.hidden = !on() || !c; if (box.hidden) return;
    const d = due(c), k = live(c), auto = app.modeOf(c) === 'auto', self = auto && app.settings().stepModes[c.step] === 'auto' && !c.mine && !c.doubt;
    const plan = sit(c.sit); const key = JSON.stringify([c.id, c.step, c.sit, c.doubt, c.stepWhy, c.stepBy, d, k && [k.reason, k.at], c.mine, auto, self]); if (box.dataset.key === key) return; box.dataset.key = key;
    const btn = (textContent, title, onclick, cls = '') => h('button', { type: 'button', className: `btn quiet ${cls}`, textContent, title, onclick });
    box.replaceChildren(h('span', { className: 'careStep', title: c.stepBy === 'ai' ? `AI đọc chat và đơn để xác định${c.stepWhy ? `: ${c.stepWhy}` : ''}` : 'Tạm đoán theo đơn hàng. AI xác định lại khi soạn câu trả lời' }, h('b', { textContent: c.step ? `Bước ${c.step}` : 'Chưa rõ bước' }), c.step ? ` ${STEPS[c.step][0]}` : ''),
      plan ? h('span', { className: 'careSit muted cut', textContent: `${plan.code} ${plan.name}`, title: `Tình huống ${plan.code} trong kế hoạch: ${plan.name}. Quản lý: ${plan.manager || 'không cần làm gì'}` }) : '',
      c.doubt ? h('span', { className: 'chip warn', textContent: 'Xem lại bước', title: `${c.doubt}. AI không tự gửi câu này` }) : '',
      d ? h('span', { className: `chip ${d[1]}`, textContent: d[0], title: DUE_TIP }) : '',
      c.mine ? h('span', { className: 'chip warn', textContent: 'Bạn tự xử lý', title: 'AI không soạn và không gửi cho khách này' }) : auto ? h('span', { className: `chip ${self ? 'info' : ''}`, textContent: self ? 'AI tự gửi' : 'Chờ bạn duyệt', title: self ? 'Shop để Tự gửi và bước này để AI tự làm' : c.doubt ? 'Chưa chắc khách ở bước nào nên chờ bạn duyệt' : 'Shop để Tự gửi nhưng bước này đang để Người duyệt' }) : '',
      h('span', { className: 'grow' }),
      btn(k ? `Ca: ${k.reason}` : 'Mở ca', k ? 'Xem tóm tắt, ghi chú và đóng ca' : 'Theo dõi vấn đề của khách này tới khi xong', () => openCase(c.id), k ? 'caseOn' : ''),
      btn(c.mine ? 'Giao lại cho AI' : 'Tôi xử lý khách này', c.mine ? 'AI soạn lại cho khách này theo chế độ của shop' : 'AI ngừng soạn và gửi cho riêng khách này', () => send(c.id, { action: c.mine ? 'ai' : 'mine' })));
  }

  // ---- ca sự cố ----
  let at = '';
  const line = (name, value) => (value ? h('p', {}, h('span', { textContent: name }), h('b', { textContent: value })) : null);
  function openCase(id) {
    const c = app.convs.get(id), k = live(c), o = k?.order, s = sit(k?.sit); at = id;
    $('caseTitle').textContent = k ? 'Ca cần xử lý' : 'Mở ca'; $('caseWho').textContent = `${c.buyer.name || 'Khách'} · ${c.shopName}`;
    $('caseReason').replaceChildren(...app.reasons().map((r) => h('option', { value: r, textContent: r }))); $('caseReason').value = k?.reason || app.reasons().at(-1); hint();
    $('caseFacts').hidden = !k; $('caseFacts').replaceChildren(...(k ? [line('Khách muốn', k.want || 'AI chưa tóm tắt'), line('Tình huống', s && `${s.code} ${s.name}`), line('Việc của quản lý', s?.manager), line('Món', o?.item), line('Đơn hàng', o && [app.orderStatus(o.status), o.total].join(' · ')), line('Dự kiến giao trước', o && !o.deliveredAt && app.when(o.deliverBy)), line('Đã giao', o && app.when(o.deliveredAt)), line('Lần quét mới nhất', !o?.deliveredAt && o?.scan), line('Yêu cầu hoàn', o?.ret && app.returnStatus(o.ret)), line('Mở ca', `${app.when(k.at)}, ${{ ai: 'AI nhận ra', app: 'app tự mở' }[k.by] || 'bạn mở'}`)].filter(Boolean) : []));
    $('caseNotes').replaceChildren(...(k?.notes || []).map((n) => h('li', {}, h('b', { textContent: n.text }), h('small', { textContent: app.when(n.t) }))));
    $('caseNote').value = ''; $('caseSave').textContent = k ? 'Lưu' : 'Mở ca'; $('caseTell').hidden = $('caseEnd').hidden = !k; $('caseTell').disabled = !app.ready() || !c.available;
    if (!$('case').open) $('case').showModal();
  }
  const hint = () => { $('caseHint').textContent = HINT[$('caseReason').value] || ''; $('caseHint').hidden = !$('caseHint').textContent; };
  $('caseReason').onchange = hint; $('caseClose').onclick = () => $('case').close();
  const values = () => ({ reason: $('caseReason').value, note: $('caseNote').value });
  async function save(action, done) { const id = at, busy = [$('caseSave'), $('caseEnd'), $('caseTell')]; busy.forEach((b) => { b.disabled = true; });
    try { await app.api(app.path(id, 'care'), { action, ...values() }); $('case').close(); app.toast(done); return id; } catch (e) { app.toast(e.message, 'bad'); return ''; } finally { busy.forEach((b) => { b.disabled = false; }); } }
  $('caseSave').onclick = () => { const k = live(app.convs.get(at)); save(k ? 'save' : 'open', k ? 'Đã lưu ca' : 'Đã mở ca'); };
  $('caseEnd').onclick = async () => { const c = app.convs.get(at); if (c && waiting(c) && !await app.ask('Đóng ca khi khách còn đang chờ?', 'Tin gần nhất của khách chưa được trả lời. Đóng ca không trả lời thay bạn.', 'Vẫn đóng ca')) return; save('close', 'Đã đóng ca'); };
  $('caseTell').onclick = async () => { const text = $('caseNote').value.trim(); if (!text) { $('caseNote').focus(); return app.toast('Ghi quyết định của bạn trước, AI sẽ viết thành tin cho khách', 'bad'); }
    const id = await save('save', 'AI đang viết, xem lại trước khi gửi'); if (id) app.write(id, text); };

  // ---- công tắc từng bước (Cài đặt) ----
  function steps() {
    $('stepBox').hidden = !on(); if (!on()) return; const m = app.settings().stepModes;
    $('stepList').replaceChildren(...Object.entries(STEPS).map(([k, [name, note]]) => { const i = h('input', { type: 'checkbox', className: 'u433-in', checked: m[k] === 'auto', id: `step${k}` }); i.setAttribute('role', 'switch'); i.onchange = () => flip(k, i);
      return h('label', { className: 'u433-row stepRow' }, h('span', { className: 'stepText' }, h('b', { textContent: `${k}. ${name}` }), h('span', { className: 'muted', textContent: note })), h('span', { className: 'stepState', textContent: m[k] === 'auto' ? 'AI tự làm' : 'Người duyệt' }), i, h('span', { className: 'u433-sw' })); }));
  }
  async function flip(k, i) {
    const want = i.checked, n = app.autoShops(); i.checked = !want;
    if (want && !await app.ask(`Để AI tự làm bước ${STEPS[k][0].toLowerCase()}?`, n ? `AI sẽ gửi thẳng cho khách ở bước này tại ${n} shop đang Tự gửi, từ tin tiếp theo. Nháp đang chờ duyệt vẫn chờ bạn.` : 'Chưa shop nào đang Tự gửi nên chưa có gì thay đổi. AI chỉ tự gửi khi shop cũng để Tự gửi.', 'Để AI tự làm')) return;
    try { app.saved(await app.api('/api/settings', { stepModes: { [k]: want ? 'auto' : 'draft' } })); app.toast(want ? 'Đã để AI tự làm bước này' : 'Bước này chờ bạn duyệt'); } catch (e) { app.toast(e.message, 'bad'); } steps(); document.getElementById(`step${k}`)?.focus();
  }
  setInterval(() => { app.redraw(); refresh(); }, 60_000);
  return { refresh, chat, listChip, steps, names: (m) => Object.keys(STEPS).filter((k) => m[k] === 'auto').map((k) => STEPS[k][0].toLowerCase()) };
}
