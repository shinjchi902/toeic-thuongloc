# TOEIC Thương Lộc 🍰 — Mỗi ngày một miếng bánh

Web app học từ vựng TOEIC cho người đi làm: ôn cách quãng, nhiều dạng bài xoay vòng mỗi ngày, hội thoại AI, nói tự do, bản đồ lộ trình kiểu Duolingo, góc bài hát, nhắc học trên iPhone.

- Web: https://shinjchi902.github.io/toeic-thuongloc/
- Hướng dẫn: [HUONG_DAN.md](HUONG_DAN.md)

| Thư mục | Nội dung |
|---|---|
| `index.html`, `css/`, `js/`, `sw.js` | Web app (GitHub Pages) |
| `data/words.json` | Kho 1.500 từ, 100 ngày |
| `worker/worker.js` | Cloudflare Worker: đồng bộ, nhắc học, hội thoại & chấm bằng Gemini |
| `src/` | Danh sách từ gốc + script tạo `words.json` (giữ `ids.lock.json`) |
