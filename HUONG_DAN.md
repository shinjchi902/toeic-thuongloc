# Hướng dẫn cài đặt — TOEIC Thương Lộc 🍰

## 🆕 Cập nhật lên bản 2 (nếu anh đã cài bản 1)
1. **GitHub:** giải nén zip → vào repo → **Add file → Upload files** → kéo **tất cả** file và **cả các thư mục** (`css`, `js`, `data`, `icons`, `src`, `worker`) vào → **Commit changes**. File trùng tên sẽ được ghi đè.
2. **Cloudflare:** vào Worker `toeic-thuongloc` → **Edit code** → xóa hết, dán nội dung mới của `worker/worker.js` → **Deploy**. (KV, Secret, Cron giữ nguyên, không cần làm lại.)
3. Trên iPhone: đóng hẳn app 🍰 rồi mở lại 1–2 lần để nhận bản mới.

---

Tổng thời gian cài đặt khoảng 30 phút, làm một lần là xong. Có 4 bước:

| Bước | Làm gì | Ở đâu |
|---|---|---|
| 1 | Tải web lên GitHub và bật GitHub Pages | Máy tính |
| 2 | Lấy API key của Gemini | Máy tính |
| 3 | Tạo Cloudflare Worker (nhắc học, đồng bộ, AI chấm câu) | Máy tính |
| 4 | Cài app lên iPhone và kết nối | iPhone |

---

## Bước 1 — Tải lên GitHub và bật GitHub Pages

1. Giải nén file `toeic-thuongloc.zip` ra một thư mục trên máy tính.
2. Mở repo: https://github.com/shinjchi902/toeic-thuongloc
3. Bấm **Add file → Upload files**. Nếu repo đang trống, bấm vào dòng chữ **uploading an existing file**.
4. Mở thư mục vừa giải nén, chọn **tất cả** file và thư mục bên trong (Ctrl + A), rồi **kéo thả** vào trang GitHub.
   - Phải kéo phần *bên trong* thư mục, để `index.html` nằm ngay ở gốc repo, không nằm trong một thư mục con.
   - Nên dùng Chrome hoặc Edge trên máy tính, vì kéo thả cả thư mục con hoạt động tốt nhất.
5. Kéo xuống dưới, bấm **Commit changes**.
6. Vào **Settings → Pages**:
   - Mục *Source*: chọn **Deploy from a branch**
   - Mục *Branch*: chọn **main** và **/ (root)**, rồi bấm **Save**
7. Chờ khoảng 1–2 phút rồi mở: **https://shinjchi902.github.io/toeic-thuongloc/**

> Lưu ý: repo phải để **Public** thì GitHub Pages mới miễn phí. Trong repo không có mật khẩu hay API key nào, nên để công khai vẫn an toàn.

---

## Bước 2 — Lấy API key của Gemini

1. Vào https://aistudio.google.com và đăng nhập bằng tài khoản Google.
2. Bấm **Get API key → Create API key**.
3. Sao chép chuỗi key và cất tạm. Key này sẽ dán vào Cloudflare ở Bước 3.
   - **Không** dán key vào GitHub hay vào app trên điện thoại.

---

## Bước 3 — Tạo Cloudflare Worker

Giao diện Cloudflare thỉnh thoảng đổi chữ, nhưng các mục chính vẫn như dưới đây.

### 3.1 Tạo Worker
1. Đăng nhập https://dash.cloudflare.com → vào **Workers & Pages** → bấm **Create** → chọn **Create Worker** (mẫu "Hello World").
2. Đặt tên **toeic-thuongloc** rồi bấm **Deploy**.
3. Bấm **Edit code**. Xóa hết code mẫu, dán toàn bộ nội dung file `worker/worker.js`, rồi bấm **Deploy**.
4. Ghi lại địa chỉ Worker, có dạng `https://toeic-thuongloc.<tên-anh>.workers.dev`.

### 3.2 Tạo kho dữ liệu KV
1. Vào **Storage & Databases → KV** → bấm **Create** và đặt tên `toeic-db`.
2. Quay lại Worker **toeic-thuongloc** → tab **Settings → Bindings** → **Add** → chọn **KV namespace**:
   - *Variable name*: **DB** (viết hoa, đúng 2 chữ)
   - *KV namespace*: chọn `toeic-db`, rồi bấm **Deploy** hoặc **Save**.

### 3.3 Thêm mã bí mật
Vào Worker → **Settings → Variables and Secrets** → **Add**:

| Type | Name | Value |
|---|---|---|
| Secret | `APP_TOKEN` | Mật khẩu riêng do anh tự đặt, ví dụ `banh-ngot-2026-xyz` (dài và khó đoán) |
| Secret | `GEMINI_API_KEY` | Key lấy ở Bước 2 |
| Text *(không bắt buộc)* | `GEMINI_MODEL` | `gemini-3.5-flash-lite` |

Bấm **Deploy** để lưu. Nhớ `APP_TOKEN` vì lát nữa phải nhập trên iPhone.

### 3.4 Hẹn giờ chạy (để nhắc học)
Vào Worker → **Settings → Triggers** (có nơi ghi *Trigger Events*) → **Add → Cron Triggers** → nhập:
```
*/15 * * * *
```
Nghĩa là cứ 15 phút Worker kiểm tra một lần xem có cần nhắc anh không. Bấm **Add** để lưu.

### 3.5 Kiểm tra
Mở địa chỉ Worker trên trình duyệt. Nếu thấy dòng `{"ok":true,"app":"toeic-thuongloc-worker"}` là Worker đã chạy.

---

## Bước 4 — Cài lên iPhone

1. Mở **Safari** (bắt buộc là Safari) và vào https://shinjchi902.github.io/toeic-thuongloc/
2. Bấm nút **Chia sẻ ⬆️ → Thêm vào MH chính**. Biểu tượng 🍰 **Miếng Bánh** sẽ xuất hiện trên màn hình chính.
3. **Mở app từ biểu tượng 🍰** (không mở bằng Safari) → vào tab **Cài đặt**:
   - **Kết nối máy chủ**: dán địa chỉ Worker và `APP_TOKEN`, rồi bấm **Lưu & kiểm tra**. Phải thấy dòng "✅ Kết nối thành công · AI chấm câu sẵn sàng".
   - **Thông báo trên iPhone**: bấm **Bật thông báo**, chọn **Cho phép**, rồi bấm **Gửi thử**. Vài giây sau sẽ có thông báo.
   - **Giờ nhắc học**: chỉnh giờ theo ý anh, rồi bấm **Lưu cài đặt nhắc**.
4. Trên máy tính, anh cũng có thể mở cùng địa chỉ và nhập kết nối như trên. Tiến độ học sẽ tự đồng bộ giữa iPhone và máy tính.

**Yêu cầu:** iPhone chạy iOS 16.4 trở lên. Kiểm tra ở *Cài đặt → Cài đặt chung → Giới thiệu*.

---

## Cách học mỗi ngày

- Mỗi ngày có **1 miếng bánh gồm 5 phần**, mất khoảng 45 phút:
  1. Ôn trộn từ cũ
  2. 15 từ mới
  3. Viết câu, AI chấm
  4. Đọc to
  5. Kiểm tra nhanh
- Các phần mở lần lượt. Học dở thì cứ đóng app, lần sau mở lại sẽ học tiếp đúng chỗ.
- Xong **100%** thì app chúc mừng, ngừng nhắc và khóa bài mới. **0h hôm sau** mới mở miếng bánh tiếp theo. Trong lúc chờ, anh vẫn bấm "Ôn thêm" được nếu muốn.
- Chưa xong mà tới giờ nhắc liên tục (mặc định từ 20:00 đến 23:00, mỗi 30 phút) thì iPhone sẽ nhắc cho đến khi anh học xong.
- Lịch ôn tự động: một từ trả lời đúng sẽ được ôn lại sau **1 → 3 → 7 → 14 → 30 → 60 ngày**. Trả lời sai thì từ đó quay về ôn lại ngày mai.
- Nếu số từ đến hạn ôn vượt 80, app tạm dừng từ mới để anh ôn cho kịp.

## Khi gặp sự cố

| Hiện tượng | Cách xử lý |
|---|---|
| Không nhận được thông báo | Phải mở app từ biểu tượng 🍰, không phải từ Safari. Kiểm tra *Cài đặt iPhone → Thông báo → Miếng Bánh* đã bật chưa. Bấm lại **Bật thông báo** rồi **Gửi thử**. |
| Mic không nhận giọng khi mở từ biểu tượng 🍰 | Mở cùng địa chỉ bằng Safari để học phần đọc to. Hoặc sau 3 lần thử, bấm "Bỏ qua (tôi đã đọc to)". |
| Báo "Sai mã bí mật" | `APP_TOKEN` trên app phải giống hệt Secret trên Cloudflare. |
| AI chấm báo lỗi | Kiểm tra lại `GEMINI_API_KEY`. Nếu lỗi tên model, đổi `GEMINI_MODEL` thành model mới nhất ghi trên trang Google AI Studio. Khi AI lỗi, app tự chuyển sang chấm offline: chỉ kiểm tra câu có đúng từ và đủ 5 từ, không kiểm tra ngữ pháp. |
| Sửa web xong mà iPhone chưa thấy bản mới | Đóng hẳn app (vuốt lên trong trình đa nhiệm) rồi mở lại 1–2 lần. |

## Bản 2 có gì mới
- **Kho 1.500 từ (100 ngày)**, mỗi từ có emoji gợi hình; nút **🎬 Video thật** mở YouGlish để nghe người bản xứ nói từ đó trong video YouTube.
- **Mỗi ngày một tổ hợp bài khác nhau** (lặp lại sau 30 ngày):
  - Phần 3 xoay vòng: Hội thoại AI · Viết câu AI chấm · Xếp câu · Email công sở · Nghe – chép chính tả
  - Phần 4 xoay vòng: Nói tự do (AI nhận xét) · Đọc to câu mẫu · Nhập vai hội thoại
  - Phần 5 xoay vòng: Kiểm tra nhiều dạng · Ghép cặp tốc độ (có kỷ lục)
  - Ôn trộn: mỗi thẻ một dạng (lật thẻ, gõ, nghe–gõ, chọn nghĩa, chọn từ, ghép chữ)
- **Bản đồ kiểu Duolingo**: 7 chặng bánh 🍪→🎂, mỗi ô là 1 ngày học trọn vẹn, rương mỗi 7 ngày, cổng 🏆 cuối chặng.
- **Góc bài hát 🍨** (không bắt buộc): nhúng YouTube, lặp A–B, tốc độ 0.75, ghi âm giọng mình để so.
- Hội thoại AI được lưu tạm 3 ngày trên Worker nên không tốn lượt Gemini khi mở lại.

## Thêm từ vựng
Kho hiện có **1.500 từ (100 ngày)**, gồm TOEIC, IT và giao tiếp công sở. Danh sách gốc nằm trong `src/words/*.txt`, mỗi dòng có dạng:
```
từ|/phiên âm/|loại từ|nghĩa tiếng Việt|câu ví dụ tiếng Anh|dịch câu ví dụ|emoji
```
File `src/ids.lock.json` giữ nguyên số thứ tự của các từ cũ — **đừng xóa** file này, nếu không tiến độ học sẽ bị lệch.
Sau khi thêm dòng mới, chạy `python3 src/build_words.py` để tạo lại `data/words.json`, rồi tải file đó lên GitHub. Hoặc nhờ Claude làm giúp.
