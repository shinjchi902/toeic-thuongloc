# TOEIC Thương Lộc 🍰 — Mỗi ngày một miếng bánh

Web app học từ vựng TOEIC cho người đi làm: flashcard, ôn cách quãng, viết câu (AI chấm), đọc to (nhận giọng), kiểm tra nhanh, nhắc học trên iPhone.

- Web: https://shinjchi902.github.io/toeic-thuongloc/
- Hướng dẫn cài đặt: [HUONG_DAN.md](HUONG_DAN.md)

| Thư mục | Nội dung |
|---|---|
| `index.html`, `css/`, `js/`, `sw.js` | Web app (GitHub Pages) |
| `data/words.json` | Kho 907 từ, 61 ngày |
| `worker/worker.js` | Cloudflare Worker: đồng bộ, nhắc học, chấm câu Gemini |
| `src/` | Danh sách từ gốc + script tạo `words.json` |
