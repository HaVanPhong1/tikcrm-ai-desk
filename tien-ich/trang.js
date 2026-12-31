// Chạy trong trang chat.tikcrm.net: thấy tài khoản đăng nhập thay đổi thì báo cho app.
let done = '', next = 0, busy = false;
const timer = setInterval(check, 2000);
async function check() {
  const token = localStorage.getItem('access_token') || '';
  if (busy || !token || token === done || Date.now() < next) return;
  busy = true;
  try {
    const r = await chrome.runtime.sendMessage({ token });
    if (r?.retry) next = Date.now() + 5000; // app chưa mở hoặc mạng lỗi: thử lại sau
    else done = token;
  } catch { if (!chrome.runtime?.id) clearInterval(timer); } // tiện ích vừa được cập nhật hoặc gỡ
  busy = false;
}
check();
