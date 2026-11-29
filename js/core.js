// Logic thuần (không đụng giao diện) — lịch ôn, kế hoạch ngày, so khớp đáp án.

export const STEPS = [
  { id: "review", name: "Ôn trộn từ cũ", icon: "🔁", mins: 10, color: "blue" },
  { id: "new", name: "Học từ mới", icon: "🧁", mins: 15, color: "purple" },
  { id: "write", name: "Ngữ cảnh", icon: "📰", mins: 8, color: "orange" },
  { id: "speak", name: "Bật tiếng nói", icon: "🎤", mins: 6, color: "green" },
  { id: "quiz", name: "Thử thách", icon: "🏆", mins: 5, color: "pink" },
];

/* Các dạng bài xoay vòng theo ngày — mỗi ngày một tổ hợp khác nhau */
export const MIX = {
  write: {
    dialogue: { name: "Hội thoại hôm nay", icon: "💬", sub: "Đọc – nghe hội thoại AI viết, trả lời 3 câu hỏi" },
    write: { name: "Viết câu – AI chấm", icon: "✍️", sub: "Tự đặt câu đời thường, AI sửa lỗi" },
    scramble: { name: "Xếp câu", icon: "🧩", sub: "Chạm các mảnh để ghép lại câu đúng" },
    email: { name: "Email công sở", icon: "📧", sub: "Đọc email/thông báo kiểu TOEIC, trả lời câu hỏi" },
    dictation: { name: "Nghe – chép chính tả", icon: "🎧", sub: "Nghe câu và gõ lại" },
  },
  speak: {
    free: { name: "Nói tự do", icon: "🗣️", sub: "Trả lời câu hỏi bằng giọng nói, AI nhận xét" },
    read: { name: "Đọc to câu mẫu", icon: "🎤", sub: "Đọc to, app chấm độ khớp" },
    roleplay: { name: "Nhập vai hội thoại", icon: "🎭", sub: "Anh nói vai B, app đọc vai A" },
  },
  quiz: {
    quiz: { name: "Kiểm tra nhanh", icon: "✅", sub: "10 câu nhiều dạng" },
    match: { name: "Ghép cặp tốc độ", icon: "⚡", sub: "Ghép từ với nghĩa — đua với đồng hồ" },
  },
};
const CYCLE = { write: ["dialogue", "write", "scramble", "email", "dictation"], speak: ["free", "read", "roleplay"], quiz: ["quiz", "match"] };
export function dayMix(n) {
  return { write: CYCLE.write[n % 5], speak: CYCLE.speak[n % 3], quiz: CYCLE.quiz[n % 2] };
}
export function stepInfo(step, day) {
  const kind = day && day.plan && day.plan.mix && day.plan.mix[step.id];
  const m = kind && MIX[step.id] && MIX[step.id][kind];
  return m ? { ...step, name: m.name, icon: m.icon, sub: m.sub, kind } : { ...step, kind: null };
}

/* Bản đồ lộ trình: 7 chặng bánh, mỗi ô = 1 ngày học hoàn thành */
export const STAGES = [
  { n: 1, from: 1, to: 30, name: "Bánh quy giòn", icon: "🍪", level: "A2", desc: "Khởi động: làm quen nhịp học mỗi ngày" },
  { n: 2, from: 31, to: 60, name: "Bánh bò", icon: "🍥", level: "A2", desc: "Vững nền: từ vựng công sở cơ bản" },
  { n: 3, from: 61, to: 90, name: "Bánh su kem", icon: "🧁", level: "A2+", desc: "Tăng tốc: hội thoại & email" },
  { n: 4, from: 91, to: 120, name: "Bánh flan", icon: "🍮", level: "B1 (~550)", desc: "Luyện Part 3–4, Part 5–6" },
  { n: 5, from: 121, to: 150, name: "Tiramisu", icon: "☕", level: "B1", desc: "Luyện đề theo từng Part" },
  { n: 6, from: 151, to: 180, name: "Bánh kem dâu", icon: "🍓", level: "B1+ (~600)", desc: "Đề full mỗi tuần" },
  { n: 7, from: 181, to: 200, name: "Bánh cưới 3 tầng", icon: "🎂", level: "Đích 650+", desc: "Về đích & thi thật" },
];
export const TOTAL_DAYS = 200;
export function stageOf(n) { return STAGES.find((s) => n >= s.from && n <= s.to) || STAGES[STAGES.length - 1]; }

// khoảng cách ôn (ngày) theo cấp độ; cấp 1 = vừa học
export const INTERVALS = [0, 1, 3, 7, 14, 30, 60, 120];
export const MASTER_LEVEL = 5; // từ cấp 5 coi là "đã thuộc"
export const REVIEW_CAP = 60; // tối đa thẻ ôn/ngày
export const BACKLOG_PAUSE = 80; // quá số này thì tạm dừng từ mới

export const DEFAULT_SETTINGS = {
  name: "Thương",
  newPerDay: 15,
  tzOffset: 420,
  reminders: ["06:45", "12:15", "21:30"],
  nag: { enabled: true, start: "20:00", every: 30, end: "23:00" },
  offDays: [],
  push: true,
  voice: "",
  rate: 0.9,
};

export function dateKey(d = new Date()) {
  const y = d.getFullYear(), m = String(d.getMonth() + 1).padStart(2, "0"), day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}
export function addDays(key, n) {
  const [y, m, d] = key.split("-").map(Number);
  const dt = new Date(y, m - 1, d + n);
  return dateKey(dt);
}
export function diffDays(a, b) {
  const pa = a.split("-").map(Number), pb = b.split("-").map(Number);
  return Math.round((Date.UTC(pb[0], pb[1] - 1, pb[2]) - Date.UTC(pa[0], pa[1] - 1, pa[2])) / 86400000);
}

export function newState(today) {
  return { version: 1, startDate: today, cards: {}, days: {}, settings: { ...DEFAULT_SETTINGS }, writes: [], updatedAt: 0 };
}

export function shuffle(arr, rnd = Math.random) {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

export function dueIds(state, today) {
  return Object.entries(state.cards)
    .filter(([, c]) => c.due <= today)
    .sort((x, y) => (x[1].due < y[1].due ? -1 : x[1].due > y[1].due ? 1 : x[1].lv - y[1].lv))
    .map(([id]) => Number(id));
}

/** Tạo kế hoạch cho một ngày (gọi 1 lần khi mở app lần đầu trong ngày). */
export function buildPlan(state, words, today, rnd = Math.random) {
  const due = dueIds(state, today);
  const review = shuffle(due.slice(0, REVIEW_CAP), rnd);
  const paused = due.length > BACKLOG_PAUSE;
  const want = paused ? 0 : Number(state.settings.newPerDay) || 15;
  const newIds = [];
  for (const w of words) {
    if (newIds.length >= want) break;
    if (!state.cards[w.id]) newIds.push(w.id);
  }
  const base = newIds.length ? newIds : review;
  const pick = shuffle(base, rnd);
  const n = Object.keys(state.days).length; // chỉ số ngày để xoay vòng dạng bài
  return {
    v: 2,
    n,
    mix: dayMix(n),
    review,
    newIds,
    paused,
    backlog: due.length,
    writeIds: pick.slice(0, 3),
    speakIds: shuffle(base, rnd).slice(0, 5),
  };
}

export function ensureDay(state, words, today, rnd) {
  let day = state.days[today];
  if (day && day.plan && !day.plan.mix) day.plan.mix = dayMix(day.plan.n || 0); // kế hoạch cũ (bản 1)
  if (!day || !day.plan) {
    day = state.days[today] = { plan: buildPlan(state, words, today, rnd), steps: {}, progress: {}, done: false };
    if (!day.plan.review.length) day.steps.review = true; // không có gì để ôn
  }
  return day;
}

export function stepsDone(day) {
  return STEPS.filter((s) => day && day.steps && day.steps[s.id]).length;
}
export function nextStep(day) {
  return STEPS.find((s) => !(day.steps && day.steps[s.id])) || null;
}

/** Ghi nhận kết quả ôn 1 thẻ. ok=true: lên cấp; false: về cấp 1 (ôn lại ngày mai). */
export function gradeCard(state, id, ok, today) {
  const c = state.cards[id] || { lv: 0, seen: 0, wrong: 0 };
  c.seen = (c.seen || 0) + 1;
  if (ok) c.lv = Math.min(INTERVALS.length - 1, (c.lv || 0) + 1);
  else { c.lv = 1; c.wrong = (c.wrong || 0) + 1; }
  c.due = addDays(today, INTERVALS[c.lv]);
  c.last = today;
  state.cards[id] = c;
  return c;
}
/** Từ mới học xong hôm nay → cấp 1, ôn ngày mai. */
export function learnCard(state, id, today) {
  if (state.cards[id]) return state.cards[id];
  state.cards[id] = { lv: 1, seen: 1, wrong: 0, due: addDays(today, 1), last: today, learned: today };
  return state.cards[id];
}

export function streak(state, today) {
  let n = 0, k = today;
  if (!(state.days[k] && state.days[k].done)) k = addDays(k, -1);
  while (state.days[k] && state.days[k].done) {
    n++;
    k = addDays(k, -1);
  }
  return n;
}

export function stats(state, today) {
  const cards = Object.values(state.cards);
  return {
    learned: cards.length,
    mastered: cards.filter((c) => c.lv >= MASTER_LEVEL).length,
    dueTomorrow: cards.filter((c) => c.due <= addDays(today, 1)).length,
    streak: streak(state, today),
    daysDone: Object.values(state.days).filter((d) => d.done).length,
  };
}

/* ---------------- so khớp đáp án ---------------- */
export function norm(s) {
  return String(s || "")
    .toLowerCase()
    .replace(/[’‘`]/g, "'")
    .replace(/é/g, "e")
    .replace(/[^a-z0-9' -]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}
export function lev(a, b) {
  const m = a.length, n = b.length;
  if (!m) return n;
  if (!n) return m;
  let prev = Array.from({ length: n + 1 }, (_, j) => j);
  for (let i = 1; i <= m; i++) {
    const cur = [i];
    for (let j = 1; j <= n; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = cur;
  }
  return prev[n];
}
/** Gõ từ: phải đúng chính tả (bỏ qua hoa/thường, dấu cách thừa, gạch nối). */
export function typedOk(input, word) {
  const a = norm(input).replace(/-/g, " "), b = norm(word).replace(/-/g, " ");
  return a === b;
}
/** Nhận giọng nói: lời nói có chứa từ (cho phép sai nhẹ). */
export function spokenWordOk(alternatives, word) {
  const target = norm(word).replace(/-/g, " ");
  return alternatives.some((alt) => {
    const t = norm(alt).replace(/-/g, " ");
    if (t === target || (" " + t + " ").includes(" " + target + " ")) return true;
    const tol = target.length <= 4 ? 0 : target.length <= 8 ? 1 : 2;
    if (lev(t, target) <= tol) return true;
    // so từng cụm cùng độ dài
    const tw = t.split(" "), n = target.split(" ").length;
    for (let i = 0; i + n <= tw.length; i++) if (lev(tw.slice(i, i + n).join(" "), target) <= tol) return true;
    return false;
  });
}
/** Đọc câu: tỉ lệ từ trong câu mẫu được nhận ra. Trả về {ratio, marks:[bool]} */
export function sentenceMatch(alternatives, sentence) {
  const target = norm(sentence).replace(/-/g, " ").split(" ").filter(Boolean);
  let best = { ratio: 0, marks: target.map(() => false) };
  for (const alt of alternatives) {
    const said = norm(alt).replace(/-/g, " ").split(" ").filter(Boolean);
    const pool = said.slice();
    const marks = target.map((w) => {
      const i = pool.findIndex((s) => s === w || (w.length > 4 && lev(s, w) <= 1));
      if (i >= 0) { pool.splice(i, 1); return true; }
      return false;
    });
    const ratio = marks.filter(Boolean).length / Math.max(1, target.length);
    if (ratio > best.ratio) best = { ratio, marks };
  }
  return best;
}
/** Chấm câu offline (khi chưa kết nối AI). */
export function offlineSentenceCheck(sentence, word, example) {
  const s = String(sentence || "").trim();
  const words = s.split(/\s+/).filter(Boolean);
  const toks = norm(word).split(" ").filter((t) => t && t !== "someone" && t !== "something");
  const re = new RegExp("\\b" + toks.map((t) => (t.length > 4 && /[ey]$/.test(t) ? t.slice(0, -1) : t).replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "[a-z'-]*").join("\\W+(?:\\w+\\W+)?"), "i");
  if (words.length < 5) return { pass: false, explain: "Câu hơi ngắn — hãy viết ít nhất 5 từ." };
  if (!re.test(s)) return { pass: false, explain: `Câu chưa có từ “${word}”.` };
  if (norm(s) === norm(example)) return { pass: false, explain: "Đừng chép lại câu ví dụ — hãy tự viết một câu về cuộc sống của anh." };
  return { pass: true, explain: "Đã dùng đúng từ (chấm offline — chưa kiểm tra ngữ pháp)." };
}

/** Câu điền từ: thay đoạn 'hit' bằng ____ */
export function blankSentence(w) {
  if (!w.hit) return null;
  const i = w.ex.toLowerCase().indexOf(w.hit.toLowerCase());
  if (i < 0) return null;
  return w.ex.slice(0, i) + "_____" + w.ex.slice(i + w.hit.length);
}

/** Sinh 10 câu hỏi kiểm tra trộn từ mới + từ cũ. */
export function buildQuiz(words, byId, plan, state, rnd = Math.random) {
  const fresh = plan.newIds.slice();
  const old = shuffle(Object.keys(state.cards).map(Number).filter((id) => !fresh.includes(id)), rnd);
  let ids = shuffle(fresh, rnd).slice(0, 6);
  ids = ids.concat(old.slice(0, 10 - ids.length));
  if (ids.length < 10) ids = ids.concat(shuffle(fresh, rnd).filter((x) => !ids.includes(x))).slice(0, 10);
  ids = shuffle(ids, rnd).slice(0, 10);
  const types = ["en2vi", "vi2en", "blank", "listen"];
  return ids.map((id, i) => {
    const w = byId[id];
    let type = types[i % types.length];
    if (type === "blank" && !blankSentence(w)) type = "vi2en";
    const sameTopic = words.filter((x) => x.id !== id && x.pos.split(",")[0] === w.pos.split(",")[0]);
    const pool = sameTopic.length >= 3 ? sameTopic : words.filter((x) => x.id !== id);
    const distract = shuffle(pool, rnd).slice(0, 3);
    const opts = shuffle([w, ...distract], rnd);
    return { id, type, options: opts.map((o) => o.id) };
  });
}

/* ---------------- tiện ích bài tập ---------------- */
/** Chia câu thành mảnh để xếp (2 từ/mảnh nếu câu dài) */
export function scrambleChunks(sentence, rnd = Math.random) {
  const ws = sentence.replace(/\s+/g, " ").trim().split(" ");
  const size = ws.length > 9 ? 2 : 1;
  const chunks = [];
  for (let i = 0; i < ws.length; i += size) chunks.push(ws.slice(i, i + size).join(" "));
  let sh = shuffle(chunks, rnd), guard = 0;
  while (sh.join(" ") === chunks.join(" ") && chunks.length > 1 && guard++ < 10) sh = shuffle(chunks, rnd);
  return { chunks, shuffled: sh };
}
/** Chép chính tả: so sánh từng từ, trả về tỉ lệ đúng và đánh dấu */
export function dictationScore(input, sentence) {
  const r = sentenceMatch([input], sentence);
  return r;
}
/** Xáo chữ cái của một từ (cho dạng "sắp xếp chữ") */
export function scrambleLetters(word, rnd = Math.random) {
  const letters = word.replace(/\s+/g, " ").split("");
  let sh = shuffle(letters, rnd), g = 0;
  while (sh.join("") === letters.join("") && letters.length > 2 && g++ < 10) sh = shuffle(letters, rnd);
  return sh;
}
/** Bài "thông báo" dự phòng khi không có AI: ghép từ câu ví dụ */
export function fallbackStory(words, byId, rnd = Math.random) {
  const ws = words.map((id) => byId[id]).filter(Boolean).slice(0, 6);
  const lines = ws.map((w, i) => ({ speaker: i % 2 ? "B" : "A", name: i % 2 ? "Lan" : "Tom", text: w.ex, vi: w.exvi }));
  const qs = shuffle(ws, rnd).slice(0, 3).map((w) => {
    const others = shuffle(words.map((id) => byId[id]).filter((x) => x && x.id !== w.id), rnd).slice(0, 3);
    const opts = shuffle([w, ...others], rnd);
    return { q: `In the conversation, what does “${w.w}” mean?`, options: opts.map((o) => o.vi), answer: opts.indexOf(w), explain: `“${w.w}” nghĩa là ${w.vi}.` };
  });
  return { title: "Những câu nói hôm nay", kind: "dialogue", topic: "offline", lines, questions: qs, offline: true,
    speakPrompt: { q: `Talk about your work today. Try to use the word "${ws[0] ? ws[0].w : "work"}".`, vi: "Kể về công việc hôm nay của anh, cố dùng từ vừa học.", hint: "Bắt đầu bằng: Today I ..." } };
}
