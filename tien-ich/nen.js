// Chỉ gửi tới app chạy trên máy này. Đổi PORT trong .env thì sửa số 3900 ở đây.
const APP = 'http://localhost:3900/api/accounts/web';
chrome.runtime.onMessage.addListener((msg, from, reply) => {
  if (from.id !== chrome.runtime.id || !msg?.token) return;
  fetch(APP, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token: msg.token }) })
    .then((r) => reply({ retry: r.status >= 500 || r.status === 404 || r.status === 403 }), () => reply({ retry: true }));
  return true; // trả lời sau
});
