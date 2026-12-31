# Bàn trực tin nhắn TikCRM + AI agent

Ứng dụng chạy trên máy bạn, nhận tin mới của mọi shop trong tài khoản TikCRM và soạn hoặc gửi câu trả lời bằng AI.

## 1. Chạy thử bằng dữ liệu giả

1. Cài Node.js bản LTS (22 trở lên) tại https://nodejs.org
2. Giải nén, mở `demo.bat` (Mac/Linux: `npm install` rồi `npm run demo`)
3. Mở http://localhost:3901. Tin giả sẽ tới sau vài giây. Bản này không gọi TikCRM thật. Mặc định dùng câu mẫu; bạn có thể vào Cài đặt chọn AI thật để thử với khách giả. Mỗi lần mở lại demo, cấu hình AI của demo bị xóa.

## 2. Chạy thật

1. Chép `.env.example` thành `.env`, điền `TIKCRM_ACCESS_TOKEN`. Đừng gửi file này cho ai.
2. Mở cửa sổ lệnh trong thư mục, chạy `npm install` rồi `npm run check`. Lệnh này chỉ đọc, và báo cấu trúc dữ liệu có khớp không.
3. Nếu mọi dòng đều ĐẠT, mở `start.bat` (hoặc `npm start`) và vào http://localhost:3900
4. Vào Cài đặt, chọn AI và nhập key (xem mục 3), rồi điền "Kiến thức cho AI": đổi trả, thời gian xử lý đơn, bảng size, giọng văn. Ô "Áp dụng cho" chọn phần chung hoặc phần riêng của một shop; phần riêng được ưu tiên khi khác phần chung. Nút "Lấy từ sản phẩm khách hỏi" điền sẵn tối đa 8 sản phẩm từ trang TikTok (không tốn lượt AI), bạn đọc lại rồi mới Lưu.

### Nhiều tài khoản TikCRM

App chạy một tài khoản mỗi lúc và chuyển được khi đang chạy. Tài khoản đầu tiên lấy từ `.env`; các tài khoản sau thêm bằng một trong hai cách:

- **Tự động:** cài tiện ích trong thư mục `tien-ich` (cách cài ở `tien-ich/HUONG-DAN.txt`). Đăng nhập tài khoản nào trên chat.tikcrm.net thì app chuyển sang tài khoản đó, và tự nhận token mới khi bạn đăng nhập lại.
- **Bằng tay:** Cài đặt, mục **Tài khoản TikCRM**, dán token hoặc bấm **Chuyển sang**.

Mỗi tài khoản có hội thoại, nhật ký, kiến thức và chế độ shop riêng; AI key dùng chung. Tài khoản mới bắt đầu ở chế độ Soạn, chờ duyệt. Tài khoản không được chọn thì app không nhận tin và không tự gửi cho nó.

## 3. Chọn AI

Mở **Cài đặt**, chọn hãng, dán key. App tự kiểm tra key, tải danh sách model và chọn sẵn model phù hợp nếu biết. Bấm **Kết nối**: app hỏi thử AI một câu rồi mới lưu. Không cần khởi động lại.

- Key của từng hãng được nhớ riêng, đổi qua lại hoặc xóa ở mục **Key đã lưu**. Đổi model ở ô Model là dùng ngay.
- Key hỏng, hết tiền hoặc hết lượt thì có cảnh báo đỏ ở đầu trang. Khi AI chạy lại, app tự soạn lại cho các khách bị lỡ (shop Tự gửi thì gửi luôn).

Có sẵn 14 mục: Gemini, OpenAI, Claude, DeepSeek; Grok, Mistral, Qwen, Kimi, MiniMax, Groq; OpenRouter, OmniRoute; Ollama và "Khác" cho mọi API tương thích OpenAI.

**Dùng combo OmniRoute**

1. Chạy OmniRoute, mở http://localhost:20128, kết nối nhà cung cấp và tạo combo.
2. Nếu OmniRoute yêu cầu key, tạo ở mục API Keys.
3. Trong ứng dụng: chọn OmniRoute, dán key (nếu có), chọn trong nhóm "Combo của bạn".
4. OmniRoute ở máy khác: nhập IP máy đó vào Địa chỉ API, ví dụ `192.168.1.20:20128`, app tự thêm `http://` và `/v1`. Không tải được danh sách thì xem dòng báo lỗi rồi bấm Tải lại danh sách. Địa chỉ ngoài mạng nội bộ phải là https.

Mặc định OmniRoute mở cho cả mạng và không đòi key. Nên đặt `OMNIROUTE_SERVER_HOST=127.0.0.1` hoặc `REQUIRE_API_KEY=true`.

## 4. Chế độ của từng shop

| Chế độ | Điều xảy ra khi có tin mới |
|---|---|
| Tắt | Chỉ hiện tin, AI không làm gì |
| Soạn, chờ duyệt (mặc định) | AI soạn sẵn, bạn sửa rồi bấm gửi |
| Tự gửi | Khách nhắn xong 5 giây thì AI soạn và gửi luôn, nhưng chỉ ở những bước bạn để AI tự làm. Bước chưa bật thì chờ duyệt như trên |

Khách gửi ảnh: app tải ảnh (tối đa 4 ảnh cuối, mỗi ảnh dưới 4 MB), gửi cho AI đang dùng và hiện dòng "AI thấy trong ảnh". Tin có ảnh luôn chờ bạn duyệt, kể cả ở shop Tự gửi. Model không đọc được ảnh thì AI soạn theo phần chữ và app báo rõ.

Nút **?** ở góc trên mở Hướng dẫn: các bước cài lần đầu, ý nghĩa từng nhãn, và nút Đi một vòng chỉ từng nút trên màn hình. Rê chuột vào nút hoặc nhãn để xem giải thích.

Ở chế độ Soạn, chờ duyệt, các tin nhạy cảm được đánh dấu Cần người: hoàn tiền, đổi trả, hủy đơn, chưa nhận/mất hàng, hàng lỗi, đổi địa chỉ, khiếu nại, sức khỏe, khách gửi ảnh, khách đòi gặp người thật. Ở chế độ Tự gửi, AI vẫn trả lời các tin này và để hội thoại ở mục Cần người. Tự gửi chỉ dừng khi: câu của AI có link, ưu đãi, hứa ngày giao hoặc mã số sai sau khi đã viết lại một lần; tin quá 7 ngày (`maxAutoAgeMs`); quá 15 tin tự gửi mỗi giờ trong một hội thoại. Bộ lọc từ khóa chỉ có tiếng Anh và Tây Ban Nha. Khi bật Tự gửi, khi mở lại app hoặc bật lại AI, khách nhắn trong 7 ngày qua mà chưa ai trả lời cũng được trả lời, lần lượt từng người; khách bạn đã Bỏ qua thì không.

Ở shop Soạn, chờ duyệt, khách nhắn trong 7 ngày qua mà chưa ai trả lời và chưa có nháp cũng được soạn nháp. Bản nháp thường nằm ở mục Chờ duyệt, bản nháp nhạy cảm nằm ở mục Cần người.

Nút **Dừng AI** dừng mọi shop ngay lập tức. Tin đang gửi dở thì không thu hồi được.

### Kế hoạch chăm sóc khách

- **Hạn 24 giờ**: đếm từ tin đầu tiên của khách chưa được shop hoặc bot trả lời. Còn dưới 6 giờ và khi quá 24 giờ thì app báo, mỗi mốc một lần. Đây là app tự tính, không phải số TikTok chấm.
- **Việc hôm nay** (nút góc trên): khách quá hạn, sắp quá hạn và ca sự cố hơn 24 giờ chưa cập nhật nằm trên cùng.
- **Bước của khách**: AI xác định trong cùng lượt soạn câu trả lời (không tốn thêm lượt gọi): khách đang nói về đơn nào, có sự cố không. App kiểm lại bằng trạng thái đơn; không khớp thì hiện "Xem lại bước" và không tự gửi. AI chưa đọc thì app tạm đoán theo đơn mới nhất và từ khóa. 1 hỏi trước khi mua, 2 vừa đặt, 3 chờ giao, 4 đã nhận được hàng, 5 có sự cố, 6 sau xử lý (14 ngày). Không tra được đơn thì chưa rõ bước, và AI không tự gửi.
- **Ca sự cố**: AI tự mở khi nhận ra khách báo hoàn tiền, hàng lỗi, mất hàng... Trả lời khách không đóng ca, chỉ bạn đóng. Khách nói chưa nhận hàng khi đơn còn hạn giao thì không tính là sự cố.
- **102 tình huống**: AI chọn tình huống gần nhất trong `ke-hoach-cskh.docx` (cùng số) và làm theo. Số tình huống hiện trên đoạn chat, việc của quản lý hiện trong ca. Ca "Việc về đơn hàng", "Cần bổ sung thông tin", "Cần quản lý trả lời" không phải sự cố nên khách vẫn ở bước cũ.
- **AI tự làm ở bước nào**: Cài đặt, mục Chế độ từng shop. Mặc định mọi bước đều Người duyệt.
- **Tôi xử lý khách này**: AI ngừng soạn và gửi cho riêng khách đó tới khi bạn bấm Giao lại cho AI.

### Báo cáo, khách im lặng, báo ra điện thoại

- **Báo cáo** (nút góc trên): 7 hoặc 30 ngày, gồm tỷ lệ trả lời trong 24 giờ, thời gian chờ, ai đã trả lời, lý do phàn nàn, món bị phàn nàn nhiều và số liệu từng shop. Nút Tải về lưu file mở được bằng Excel. Câu trả lời thật của bot TikCRM cũng tính là đã trả lời khách. Lượt trả lời chỉ đếm từ khi dùng bản này; ca thì tính cả ca cũ. Đây là app tự tính, không phải số TikTok chấm.
- **Khách im lặng**: ca đang mở, shop đã hỏi khách hơn 24 giờ mà chưa có trả lời thì hiện trong Việc hôm nay. Nút Soạn tin nhắc viết sẵn tin, bạn xem rồi mới gửi; mỗi ca nhắc một lần. Im lặng hơn 7 ngày thì chuyển sang nhóm Nên đóng ca.
- **Báo ra điện thoại** (Cài đặt, mặc định tắt): báo ca rất gấp, khách sắp hoặc đã quá 24 giờ, AI lỗi, TikCRM hết phiên. Tin đi qua ứng dụng miễn phí ntfy và chỉ có tên shop cùng loại việc. Ai biết mã kênh đều đọc được.

App không duyệt hoàn tiền, hủy đơn hay đổi địa chỉ; các việc này làm trên TikCRM hoặc Seller Center.

## 5. Luồng xử lý

1. Socket.IO đẩy `TIKCRM_CHAT.NEW_MESSAGE`. TikCRM thường chỉ có tin mới sau khi sync, nên app tự sync TikTok mỗi 5 phút (`syncMs`) với các shop sync được, và mỗi 6 giờ thử lại mọi shop (`syncAllMs`). Ngoài ra app đọc danh sách hội thoại mỗi phút (`catchUpMs`, 1 request). Nhật ký ghi mỗi tin khách đến bằng đường nào và sau bao lâu.
2. Bỏ qua tin trùng ID, tin của shop, tin hệ thống.
3. Chờ 5 giây để gộp các tin liền nhau. Nếu bot TikCRM còn có thể trả lời thì đợi tới khoảng 30 giây (`botWaitMs`); bot trả lời được thì app không soạn và khách ra khỏi danh sách chờ, kể cả khách nằm chờ từ trước. Khách nhờ hủy đơn, đổi địa chỉ, báo hàng lỗi, sức khỏe hoặc gửi ảnh thì app mở ca để quản lý làm tiếp. Tắt ở Cài đặt, mục Chế độ từng shop.
4. Gọi REST: lịch sử chat và đơn hàng, kèm yêu cầu hoàn và hành trình của 3 đơn mới nhất (nhớ 5 phút). Hai phần kèm này lấy từ trang quản lý đơn `api.tikcrm.net`, chỉ đọc; hỏng thì app vẫn chạy.
   Khách hỏi size thì app xác định món đang hỏi (thẻ mới nhất, tên món khách gọi, món đã mua khi khách nói về đơn); chưa rõ thì AI hỏi lại, không dùng bảng nào. Rõ rồi thì AI đọc ảnh bảng size của đúng món đó, hai lần cho mỗi ảnh, chỉ lần đầu; số đo lưu trong `data/state.json`. Xem và sửa ở nút Bảng size trong bảng đơn hàng.
5. Bộ lọc an toàn và AI cùng xét. Một bên không chắc thì chuyển người.
6. Trước khi tự gửi, đọc lại lịch sử để chắc chưa ai trả lời và khách không nhắn thêm.
7. Gửi `POST /conversations/{id}/send-messages`, không tự gửi lại khi chưa rõ kết quả, để tránh khách nhận hai tin.
8. Mất kết nối thì tự nối lại rồi quét bù.

## 6. Cấu trúc mã

| File | Việc |
|---|---|
| `src/tikcrm.js` | Gọi REST, kết nối Socket.IO |
| `src/normalize.js` | Đổi dữ liệu TikCRM về một dạng. Sửa ở đây nếu TikCRM đổi trường |
| `src/accounts.js` | Danh sách tài khoản TikCRM, chuyển tài khoản |
| `src/engine.js` | Luồng nhận, gộp, soạn, gửi |
| `src/guard.js` | Từ khóa buộc chuyển người |
| `src/playbook.js` | 102 tình huống của kế hoạch: lời dặn cho AI, việc của quản lý, loại ca |
| `src/care.js` | Hạn 24 giờ, bước của khách, nhận ra ca sự cố |
| `src/report.js` | Tính báo cáo |
| `src/alert.js` | Báo ra điện thoại qua ntfy |
| `src/ai.js` | Prompt, gọi AI, lưu cấu hình AI |
| `src/products.js` | Đổi sản phẩm TikTok thành đoạn kiến thức |
| `src/sizes.js` | Kiểm tra số đo AI đọc từ ảnh bảng size |
| `src/providers.js` | Danh sách dịch vụ AI. Thêm dịch vụ mới ở đây |
| `public/` | Giao diện |
| `tien-ich/` | Tiện ích Chrome/Edge báo tài khoản đang đăng nhập |
| `test/` | `npm test`: 105 bài kiểm thử với TikCRM giả lập |

## 7. Cần biết

- Ứng dụng phải đang chạy và máy không ngủ thì mới nhận và trả lời tin.
- Chỉ chạy một bản cho mỗi tài khoản. Hai bản cùng tự gửi có thể trả lời trùng.
- `data/state.json` lưu tên khách, tin cuối, bản nháp và nhật ký trên máy bạn.
- `data/accounts.json` lưu token các tài khoản dạng chữ thường; dữ liệu của tài khoản thêm sau nằm ở `data/tk-<mã>/`.
- `data/ai.json` lưu AI key dạng chữ thường trên máy bạn. Đừng gửi thư mục `data` cho ai.
- Nội dung chat và đơn hàng, gồm tên, số điện thoại và địa chỉ người nhận, được gửi tới dịch vụ AI bạn chọn. AI chỉ dùng khi khách hỏi.
- `data/alert.json` lưu mã kênh báo ra điện thoại.
- Endpoint lấy theo giao diện web TikCRM nên có thể đổi không báo trước.
