// Báo cáo chăm sóc khách và mục Báo ra điện thoại trong Cài đặt.
const $ = (id) => document.getElementById(id);
const BY = { bot: 'Bot TikCRM', ai: 'AI tự gửi', aiok: 'AI soạn, bạn duyệt', me: 'Bạn viết', out: 'Trả lời ngoài app' };
const span = (s) => (s === null ? '–' : s < 3600 ? `${Math.max(1, Math.round(s / 60))} phút` : s < 172800 ? `${Math.round(s / 360) / 10} giờ` : `${Math.round(s / 8640) / 10} ngày`).replace('.', ',');
const day = (t) => new Date(t * 1000).toLocaleDateString('vi', { day: '2-digit', month: '2-digit', year: 'numeric' });
const pct = (r) => (r === null ? '–' : `${String(r).replace('.', ',')}%`);

export function start(app) {
  const { h, api, toast } = app; let days = 7, data = null, seq = 0;
  $('openReport').hidden = false;
  const tile = (value, name, note, cls = '') => h('div', { className: `repTile ${cls}` }, h('span', { textContent: name }), h('strong', { textContent: value }), h('small', { className: 'muted', textContent: note }));
  const bars = (title, list, none) => { const max = Math.max(1, ...list.map(([, n]) => n));
    return h('section', {}, h('h3', { textContent: title }), list.length ? h('ul', { className: 'repBars' }, ...list.map(([name, n]) => { const i = h('i', {}); i.style.width = `${(n / max) * 100}%`; return h('li', {}, h('span', { textContent: name }), h('b', { textContent: n }), h('em', {}, i)); })) : h('p', { className: 'muted', textContent: none })); };
  function table(r) {
    const head = ['Shop', 'Lượt trả lời', 'Trễ 24 giờ', 'Ca mới', 'Ca đang mở'];
    return h('div', { className: 'repScroll' }, h('table', {}, h('thead', {}, h('tr', {}, ...head.map((textContent) => h('th', { textContent, scope: 'col' })))),
      h('tbody', {}, ...r.shops.map((s) => h('tr', {}, h('th', { textContent: s.shop, scope: 'row' }), h('td', { textContent: s.replies }), h('td', { textContent: s.late, className: s.late ? 'bad' : '' }), h('td', { textContent: s.cases }), h('td', { textContent: s.open }))))));
  }
  function render() {
    for (const b of $('repDays').children) b.setAttribute('aria-pressed', Number(b.dataset.days) === days);
    $('repCsv').disabled = !data; if (!data) return;
    const r = data, partial = r.start > r.from;
    $('repBody').replaceChildren(
      h('p', { className: 'muted', textContent: `Từ ${day(r.from)} đến ${day(r.now)}.${partial ? ` App bắt đầu đếm lượt trả lời từ ${day(r.start)}, nên phần này chưa đủ ${r.days} ngày.` : ''}` }),
      h('div', { className: 'repTiles' },
        tile(pct(r.rate), 'Trả lời trong 24 giờ', r.total ? `Trên ${r.total} lượt, tính cả bot` : 'Chưa có lượt nào', r.rate === null ? '' : r.rate < 90 ? 'bad' : 'ok'),
        tile(span(r.wait), 'Thời gian chờ thường gặp', 'Một nửa số lượt nhanh hơn mức này'),
        tile(r.overdue, 'Đang quá 24 giờ', 'Khách chưa ai trả lời, tính tới lúc này', r.overdue ? 'bad' : ''),
        tile(r.open, 'Ca đang mở', `${r.opened} ca mới, ${r.closed} ca đã đóng${r.closeTime === null ? '' : `, thường mất ${span(r.closeTime)}`}`)),
      h('div', { className: 'repCols' }, bars('Khách phàn nàn về gì', r.reasons, 'Không có ca nào trong kỳ này.'), bars('Ai đã trả lời', r.by.map(([k, n]) => [BY[k] || k, n]), 'Chưa ghi nhận lượt nào.')),
      h('section', {}, h('h3', { textContent: 'Món bị phàn nàn nhiều' }), h('p', { className: 'muted', textContent: 'Hàng lỗi, sai size, sức khỏe và hoàn tiền. Từ 3 khách trở lên thì nên kiểm tra lô hàng hoặc trang sản phẩm.' }),
        r.items.length ? h('ul', { className: 'repItems' }, ...r.items.map((x) => h('li', {}, h('span', {}, h('b', { textContent: x.name }), h('small', { className: 'muted', textContent: `${x.shop} · chủ yếu: ${x.why.toLowerCase()}` })), h('span', { className: `chip ${x.people >= 3 ? 'bad' : ''}`, textContent: `${x.people} khách` })))) : h('p', { className: 'muted', textContent: 'Chưa có món nào.' })),
      h('section', {}, h('h3', { textContent: 'Từng shop' }), r.shops.length ? table(r) : h('p', { className: 'muted', textContent: 'Chưa có số liệu.' })),
      h('p', { className: 'muted', textContent: 'App tự tính từ chat và ca trong app. Số TikTok chấm có thể khác, xem thêm ở Seller Center.' }));
  }
  async function load() {
    const my = ++seq; data = null; render(); $('repBody').replaceChildren(h('p', { className: 'none', textContent: 'Đang tính' }));
    try { const r = await api(`/api/report?days=${days}`); if (my !== seq) return; data = r; render(); }
    catch (e) { if (my === seq) $('repBody').replaceChildren(h('p', { className: 'none', textContent: `Không tính được báo cáo: ${e.message}` })); }
  }
  $('openReport').onclick = () => { $('report').showModal(); load(); }; $('repClose').onclick = () => $('report').close();
  for (const b of $('repDays').children) b.onclick = () => { days = Number(b.dataset.days); load(); };
  // Dấu nháy đơn trước = + - @ để Excel không hiểu tên shop hay tên món là công thức
  const cell = (v) => { let s = String(v ?? ''); if (typeof v === 'string' && /^[=+\-@\t\r]/.test(s)) s = `'${s}`; return `"${s.replace(/"/g, '""')}"`; };
  $('repCsv').onclick = () => {
    const r = data; if (!r) return;
    const lines = [['Báo cáo chăm sóc khách', `${day(r.from)} đến ${day(r.now)}`], ['Đếm lượt trả lời từ', day(r.start)], ['Trả lời trong 24 giờ', pct(r.rate)], ['Thời gian chờ thường gặp', span(r.wait)], ['Đang quá 24 giờ', r.overdue], ['Ca mới', r.opened], ['Ca đã đóng', r.closed], ['Ca đang mở', r.open], [],
      ['Lý do phàn nàn', 'Số ca'], ...r.reasons, [], ['Ai đã trả lời', 'Số lượt'], ...r.by.map(([k, n]) => [BY[k] || k, n]), [], ['Món', 'Shop', 'Số khách', 'Lý do chính'], ...r.items.map((x) => [x.name, x.shop, x.people, x.why]), [],
      ['Shop', 'Lượt trả lời', 'Trễ 24 giờ', 'Ca mới', 'Ca đang mở'], ...r.shops.map((s) => [s.shop, s.replies, s.late, s.cases, s.open])];
    const a = h('a', { href: URL.createObjectURL(new Blob(['\uFEFF', lines.map((l) => l.map(cell).join(',')).join('\r\n')], { type: 'text/csv' })), download: `bao-cao-cskh-${r.days}-ngay-${new Date(r.now * 1000).toLocaleDateString('sv')}.csv` });
    a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 10_000); toast('Đã tải báo cáo');
  };

  // ---- báo ra điện thoại ----
  function alert() {
    const a = app.alert(); $('navAlertBtn').hidden = !a; if (!a) return;
    $('navAlert').textContent = a.on ? (a.error ? 'Đang lỗi' : 'Đang bật') : 'Đang tắt'; $('alertOn').checked = a.on; $('alertBox').hidden = !a.on;
    $('alertTopic').textContent = a.topic; $('alertErr').hidden = !a.error; $('alertErr').textContent = a.error;
  }
  const save = async (body, done) => { try { app.setAlert(await api('/api/alert', body)); if (done) toast(done); } catch (e) { toast(e.message, 'bad'); } alert(); };
  $('alertOn').onchange = () => save({ on: $('alertOn').checked }, $('alertOn').checked ? 'Đã bật. Làm tiếp 3 bước bên dưới' : 'Đã tắt báo ra điện thoại');
  $('alertCopy').onclick = async () => { try { await navigator.clipboard.writeText(app.alert().topic); toast('Đã chép mã kênh'); } catch { toast('Trình duyệt không cho sao chép', 'bad'); } };
  $('alertNew').onclick = async () => { if (await app.ask('Đổi mã kênh?', 'Điện thoại đang theo dõi mã cũ sẽ không nhận được tin nữa, tới khi bạn nhập mã mới.', 'Đổi mã')) save({ renew: true }, 'Đã đổi mã kênh'); };
  $('alertTest').onclick = async () => { $('alertTest').disabled = true; try { await api('/api/alert/test', {}); toast('Đã gửi. Xem điện thoại của bạn'); } catch (e) { toast(e.message, 'bad'); } $('alertTest').disabled = false; };
  alert(); return { alert };
}
