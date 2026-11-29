import * as C from "./core.js";

/* =========================================================
   Trạng thái & lưu trữ
   ========================================================= */
const LS_STATE = "tl_state_v1";
const LS_CONN = "tl_conn_v1";
let WORDS = [];
let BY_ID = {};
let S = null; // state
let CONN = { url: "", token: "" };
const today = () => C.dateKey();

function loadLocal() {
  try { S = JSON.parse(localStorage.getItem(LS_STATE)); } catch { S = null; }
  if (!S || !S.version) S = C.newState(today());
  S.settings = { ...C.DEFAULT_SETTINGS, ...(S.settings || {}), nag: { ...C.DEFAULT_SETTINGS.nag, ...((S.settings || {}).nag || {}) } };
  S.writes = S.writes || [];
  try { CONN = { ...CONN, ...JSON.parse(localStorage.getItem(LS_CONN) || "{}") }; } catch {}
}
function save({ sync = true } = {}) {
  S.updatedAt = Date.now();
  S.settings.tzOffset = -new Date().getTimezoneOffset();
  pruneOld();
  localStorage.setItem(LS_STATE, JSON.stringify(S));
  if (sync) pushSoon();
}
function pruneOld() {
  // bỏ chi tiết kế hoạch của các ngày cũ hơn 14 ngày cho nhẹ dữ liệu
  const cut = C.addDays(today(), -14);
  for (const [k, d] of Object.entries(S.days)) if (k < cut && d.plan) { delete d.plan; delete d.progress; }
  if (S.writes.length > 300) S.writes = S.writes.slice(-300);
}

/* ---------- đồng bộ với Worker ---------- */
const connected = () => !!(CONN.url && CONN.token);
async function api(path, opts = {}) {
  const url = CONN.url.replace(/\/+$/, "") + path;
  const res = await fetch(url, {
    ...opts,
    headers: { "Content-Type": "application/json", Authorization: "Bearer " + CONN.token, ...(opts.headers || {}) },
  });
  let data = null;
  try { data = await res.json(); } catch {}
  if (!res.ok && res.status !== 409) throw new Error((data && data.error) || "HTTP " + res.status);
  return { status: res.status, data };
}
let pushTimer = null;
function pushSoon() {
  if (!connected()) return;
  clearTimeout(pushTimer);
  pushTimer = setTimeout(pushState, 1200);
}
async function pushState(force = false) {
  if (!connected()) return;
  try {
    const r = await api("/api/state", { method: "PUT", body: JSON.stringify({ state: S, updatedAt: S.updatedAt, force }) });
    if (r.status === 409 && r.data && r.data.server && r.data.server.state) {
      S = r.data.server.state;
      localStorage.setItem(LS_STATE, JSON.stringify(S));
      toast("Đã lấy tiến độ mới hơn từ thiết bị khác");
      route();
    }
  } catch (e) { console.warn("sync", e); }
}
async function pullState() {
  if (!connected()) return false;
  try {
    const r = await api("/api/state");
    const srv = r.data;
    if (srv && srv.state && srv.updatedAt > (S.updatedAt || 0)) {
      S = srv.state;
      localStorage.setItem(LS_STATE, JSON.stringify(S));
      return true;
    }
    if (!srv || !srv.state || srv.updatedAt < (S.updatedAt || 0)) pushState(true);
  } catch (e) { console.warn("pull", e); }
  return false;
}

/* =========================================================
   Âm thanh: đọc mẫu & nhận giọng nói
   ========================================================= */
let VOICES = [];
function loadVoices() {
  if (!("speechSynthesis" in window)) return;
  VOICES = speechSynthesis.getVoices().filter((v) => /^en[-_]/i.test(v.lang));
}
if ("speechSynthesis" in window) { loadVoices(); speechSynthesis.onvoiceschanged = loadVoices; }
function pickVoice() {
  if (S.settings.voice) { const v = VOICES.find((x) => x.name === S.settings.voice); if (v) return v; }
  return VOICES.find((v) => /en-US/i.test(v.lang) && /Samantha|Ava|Allison|Google US|Aria|Jenny/i.test(v.name)) || VOICES.find((v) => /en-US/i.test(v.lang)) || VOICES[0];
}
function speak(text, rate) {
  if (!("speechSynthesis" in window)) return;
  speechSynthesis.cancel();
  const u = new SpeechSynthesisUtterance(text);
  const v = pickVoice();
  if (v) u.voice = v;
  u.lang = (v && v.lang) || "en-US";
  u.rate = rate || Number(S.settings.rate) || 0.9;
  speechSynthesis.speak(u);
}
const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
const canListen = !!SR;
function listen(onResult, onEnd) {
  if (!SR) { onEnd && onEnd("unsupported"); return null; }
  try { speechSynthesis && speechSynthesis.cancel(); } catch {}
  const r = new SR();
  r.lang = "en-US";
  r.interimResults = false;
  r.maxAlternatives = 5;
  r.continuous = false;
  let got = false;
  r.onresult = (e) => {
    got = true;
    const alts = [];
    for (const res of e.results) for (let i = 0; i < res.length; i++) alts.push(res[i].transcript);
    onResult(alts);
  };
  r.onerror = (e) => { onEnd && onEnd(e.error || "error"); };
  r.onend = () => { if (!got) onEnd && onEnd("nomatch"); };
  try { r.start(); } catch (e) { onEnd && onEnd("error"); }
  return r;
}

/* =========================================================
   Tiện ích giao diện
   ========================================================= */
const $ = (sel, el = document) => el.querySelector(sel);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
function toast(msg, ms = 2400) {
  const t = $("#toast");
  t.textContent = msg;
  t.classList.add("show");
  clearTimeout(t._h);
  t._h = setTimeout(() => t.classList.remove("show"), ms);
}
function highlight(w) {
  const ex = esc(w.ex);
  if (!w.hit) return ex;
  const hit = esc(w.hit);
  const i = ex.toLowerCase().indexOf(hit.toLowerCase());
  return i < 0 ? ex : ex.slice(0, i) + "<mark>" + ex.slice(i, i + hit.length) + "</mark>" + ex.slice(i + hit.length);
}
const DOW = ["CN", "T2", "T3", "T4", "T5", "T6", "T7"];
const DOW_FULL = ["Chủ nhật", "Thứ Hai", "Thứ Ba", "Thứ Tư", "Thứ Năm", "Thứ Sáu", "Thứ Bảy"];
function ring(done, total, size = 64) {
  const r = size / 2 - 6, c = 2 * Math.PI * r, p = total ? done / total : 0;
  return `<div class="ring" style="width:${size}px;height:${size}px">
    <svg width="${size}" height="${size}"><circle cx="${size / 2}" cy="${size / 2}" r="${r}" fill="#fffaf2" stroke="#dccbb0" stroke-width="6"/>
    <circle cx="${size / 2}" cy="${size / 2}" r="${r}" fill="none" stroke="${p >= 1 ? "#3f9a5f" : "#8a7449"}" stroke-width="6" stroke-linecap="round" stroke-dasharray="${c}" stroke-dashoffset="${c * (1 - p)}"/></svg>
    <div class="lbl">${done}/${total}<small>phần</small></div></div>`;
}
const MASCOT = `<svg class="mascot" viewBox="0 0 100 100" aria-hidden="true">
  <path d="M14 70 L86 70 L86 84 Q86 90 80 90 L20 90 Q14 90 14 84Z" fill="#f6d9a6" stroke="#7a5a35" stroke-width="3"/>
  <path d="M14 70 L50 22 L86 70Z" fill="#fff1dc" stroke="#7a5a35" stroke-width="3" stroke-linejoin="round"/>
  <path d="M14 70 L86 70 L86 76 L14 76Z" fill="#f08b9b"/>
  <path d="M30 49 Q36 44 42 49 Q48 54 54 49 Q60 44 66 49 L72 57 L28 57Z" fill="#f08b9b" opacity=".8"/>
  <circle cx="50" cy="18" r="7" fill="#e0533d" stroke="#7a5a35" stroke-width="2.5"/>
  <path d="M50 11 q3 -6 8 -6" stroke="#5aa778" stroke-width="3" fill="none" stroke-linecap="round"/>
  <circle cx="39" cy="81" r="3.2" fill="#2b2118"/><circle cx="61" cy="81" r="3.2" fill="#2b2118"/>
  <path d="M45 85 q5 4 10 0" stroke="#2b2118" stroke-width="2.5" fill="none" stroke-linecap="round"/>
  <circle cx="31" cy="85" r="3" fill="#f4a3a3" opacity=".7"/><circle cx="69" cy="85" r="3" fill="#f4a3a3" opacity=".7"/>
</svg>`;

/* =========================================================
   Router
   ========================================================= */
const views = { home: viewHome, words: viewWords, roadmap: viewRoadmap, settings: viewSettings };
function route() {
  const name = (location.hash.replace(/^#\/?/, "").split("/")[0]) || "home";
  const fn = views[name] || viewHome;
  document.querySelectorAll("[data-nav]").forEach((a) => a.classList.toggle("active", a.dataset.nav === (views[name] ? name : "home")));
  const v = $("#view");
  v.innerHTML = fn();
  if (fn.after) fn.after(v);
  renderSideUser();
  window.scrollTo(0, 0);
}
window.addEventListener("hashchange", route);

function renderSideUser() {
  const st = C.stats(S, today());
  $("#sideUser").innerHTML = `<b>${esc(S.settings.name)}</b><span style="color:var(--ink-3)">Mục tiêu TOEIC 650+</span>
    <div class="mini"><div><strong>🔥 ${st.streak}</strong>ngày liền</div><div><strong>${st.learned}</strong>từ đã học</div></div>`;
}

/* =========================================================
   Trang chủ
   ========================================================= */
function weekStrip() {
  const t = today();
  const [y, m, d] = t.split("-").map(Number);
  const now = new Date(y, m - 1, d);
  const mondayOffset = (now.getDay() + 6) % 7;
  let html = "";
  let doneCount = 0;
  for (let i = 0; i < 7; i++) {
    const k = C.addDays(t, i - mondayOffset);
    const dow = (i + 1) % 7;
    const done = S.days[k] && S.days[k].done;
    if (done) doneCount++;
    const off = S.settings.offDays.includes(dow);
    html += `<div class="wd ${k === t ? "today" : ""} ${done ? "done" : ""} ${off ? "off" : ""}">${DOW[dow]}<i>${done ? "✓" : ""}</i></div>`;
  }
  return { html, doneCount };
}

function viewHome() {
  const t = today();
  const day = C.ensureDay(S, WORDS, t);
  save({ sync: false });
  const st = C.stats(S, t);
  const doneN = C.stepsDone(day);
  const next = C.nextStep(day);
  const [y, m, d] = t.split("-").map(Number);
  const dow = new Date(y, m - 1, d).getDay();
  const wk = weekStrip();
  const hour = new Date().getHours();
  const greet = hour < 11 ? "Chào buổi sáng" : hour < 14 ? "Nghỉ trưa vui" : hour < 18 ? "Chào buổi chiều" : "Buổi tối an lành";
  const minsLeft = C.STEPS.filter((s) => !day.steps[s.id]).reduce((n, s) => n + s.mins, 0);
  const minsAll = C.STEPS.reduce((n, s) => n + s.mins, 0);

  const steps = C.STEPS.map((s, i) => {
    const done = !!day.steps[s.id];
    const isNext = next && next.id === s.id;
    const locked = !done && !isNext;
    let sub = "";
    if (s.id === "review") sub = day.plan.review.length ? `${day.plan.review.length} từ đến hạn ôn` : "Hôm nay chưa có từ cần ôn";
    if (s.id === "new") sub = day.plan.newIds.length ? `${day.plan.newIds.length} từ mới · thẻ, nghe, đọc, gõ` : "Tạm dừng từ mới để ôn cho kịp";
    if (s.id === "write") sub = `${day.plan.writeIds.length} câu đời thường`;
    if (s.id === "speak") sub = `${day.plan.speakIds.length} câu công sở`;
    if (s.id === "quiz") sub = "10 câu trộn từ mới + cũ";
    return `<button class="step ${done ? "done" : ""} ${isNext ? "next" : ""} ${locked ? "locked" : ""}" data-step="${s.id}" ${locked ? 'aria-disabled="true"' : ""}>
      <span class="ico c-${s.color}">${s.icon}</span>
      <span class="t"><small>Phần ${i + 1} · ${esc(sub)}</small><b>${s.name}</b></span>
      ${done ? `<span class="meta">✓ Xong</span>` : isNext ? `<span class="pill">Tiếp theo</span>` : `<span class="meta">🔒 ~${s.mins} phút</span>`}
    </button>`;
  }).join("");

  const learnedPct = Math.round((st.learned / WORDS.length) * 100);
  const dayN = C.diffDays(S.startDate, t) + 1;
  const ph = currentPhase(dayN);

  return `
  <section class="card hero">
    ${MASCOT}
    <h1>${greet}, anh ${esc(S.settings.name)}!</h1>
    <div class="hero-row">
      <div class="datechip"><div class="m">Tháng ${m}</div><div class="d">${d}<small>${DOW_FULL[dow]}</small></div></div>
      <div class="week">
        <div class="streak"><span class="flame">🔥</span><span><b>${st.streak} ngày liền</b>Tuần này ${wk.doneCount}/7</span></div>
        ${wk.html}
      </div>
      ${next ? `<button class="btn" data-step="${next.id}">🍰 ${doneN > (day.plan.review.length ? 0 : 1) ? "Học tiếp" : "Bắt đầu học"}</button>` : `<span class="btn green" style="pointer-events:none">✓ Xong hôm nay</span>`}
    </div>
  </section>

  <div class="grid2">
    <section class="card plan tape" style="--tape:#f3c9a7">
      <div class="plan-head"><span style="font-size:30px">📋</span><h2>Miếng bánh hôm nay</h2>${ring(doneN, C.STEPS.length)}</div>
      ${day.done ? `<div class="done-banner"><span class="big">🎉</span><div><b>Đã ăn hết miếng bánh hôm nay!</b><br><span style="color:var(--ink-2);font-size:14px">Nghỉ ngơi thôi anh. Miếng mới mở lúc 0h. Muốn ôn thêm thì bấm nút dưới.</span></div></div>` : ""}
      ${day.plan.paused ? `<div class="paused-note">⚠️ Đang có ${day.plan.backlog} từ đến hạn ôn — hôm nay tạm dừng từ mới để ôn cho kịp, không bị quá tải.</div>` : ""}
      ${steps}
      <div class="timebar"><span>Hôm nay ${minsAll - minsLeft}/${minsAll} phút</span><div class="bar"><i style="width:${(doneN / C.STEPS.length) * 100}%"></i></div><span>${Math.round((doneN / C.STEPS.length) * 100)}%</span></div>
      ${day.done ? `<div class="actions" style="margin-top:14px"><button class="btn ghost" id="extraBtn">🔁 Ôn thêm (không tính lịch)</button></div>` : ""}
    </section>

    <div class="side-col">
      <section class="card tape" style="--tape:#cfe3f3">
        <h3 style="font-size:18px;margin-bottom:10px">📈 Tiến độ</h3>
        <div class="stats">
          <div class="stat"><small>Từ đã học</small><b>${st.learned}</b></div>
          <div class="stat"><small>Đã thuộc</small><b>${st.mastered}</b></div>
          <div class="stat"><small>Ôn ngày mai</small><b>${st.dueTomorrow}</b></div>
          <div class="stat"><small>Ngày hoàn thành</small><b>${st.daysDone}</b></div>
        </div>
      </section>
      <section class="card road-mini tape" style="--tape:#e1d8f4">
        <h3>🗺️ Lộ trình <a href="#/roadmap" style="font-size:13px;color:var(--ink-3)">Mở →</a></h3>
        <div class="pct">${learnedPct}%<small>kho ${WORDS.length} từ</small></div>
        <div class="bar"><i style="width:${learnedPct}%"></i></div>
        <div class="phase cur"><small>Ngày ${dayN} · ${esc(ph.when)}</small>${esc(ph.title)}</div>
        ${!connected() ? `<div class="phase" style="background:#fff3cf;border-color:#ecd48a">⚙️ Chưa kết nối máy chủ nhắc học & AI chấm câu. <a href="#/settings">Vào Cài đặt</a></div>` : ""}
      </section>
    </div>
  </div>`;
}
viewHome.after = (v) => {
  v.querySelectorAll("[data-step]").forEach((b) => b.addEventListener("click", () => {
    if (b.classList.contains("locked")) { toast("Làm lần lượt từng phần nhé — phần này mở sau phần trước"); return; }
    const id = b.dataset.step;
    const day = S.days[today()];
    if (day.steps[id]) { toast("Phần này đã xong ✓"); return; }
    startStep(id);
  }));
  const ex = $("#extraBtn", v);
  if (ex) ex.addEventListener("click", startExtra);
};

/* =========================================================
   Trang "Từ của tôi"
   ========================================================= */
let wordFilter = { q: "", lv: "all" };
function viewWords() {
  const learned = Object.keys(S.cards).length;
  return `
  <div class="section-title"><h2>Từ của tôi</h2><span class="hand">${learned} từ đã học / ${WORDS.length}</span></div>
  <div class="card">
    <div class="toolbar">
      <input class="input" id="wq" placeholder="Tìm từ hoặc nghĩa..." value="${esc(wordFilter.q)}" style="flex:1;min-width:200px" />
    </div>
    <div class="chips" id="wlv" style="margin-bottom:14px">
      ${[["all", "Đã học"], ["weak", "Hay quên"], ["mid", "Đang nhớ"], ["master", "Đã thuộc"], ["future", "Chưa học"]].map(([k, l]) => `<button class="chip ${wordFilter.lv === k ? "on" : ""}" data-lv="${k}">${l}</button>`).join("")}
    </div>
    <div class="wlist" id="wl"></div>
  </div>`;
}
viewWords.after = (v) => {
  const draw = () => {
    const q = C.norm(wordFilter.q);
    let list = WORDS.filter((w) => {
      const c = S.cards[w.id];
      if (wordFilter.lv === "future") return !c;
      if (!c) return false;
      if (wordFilter.lv === "weak") return c.lv <= 2 || c.wrong >= 2;
      if (wordFilter.lv === "mid") return c.lv >= 3 && c.lv < C.MASTER_LEVEL;
      if (wordFilter.lv === "master") return c.lv >= C.MASTER_LEVEL;
      return true;
    });
    if (q) list = list.filter((w) => C.norm(w.w).includes(q) || w.vi.toLowerCase().includes(wordFilter.q.toLowerCase()));
    const shown = list.slice(0, 200);
    $("#wl", v).innerHTML = shown.length ? shown.map((w) => {
      const c = S.cards[w.id];
      return `<div class="witem"><button class="icon-btn" data-say="${w.id}" aria-label="Nghe">🔊</button>
        <div style="min-width:0"><div class="w">${esc(w.w)} <span class="ipa">${esc(w.ipa)}</span></div><div class="vi">${esc(w.vi)}</div></div>
        ${c ? `<span class="lv lv${c.lv}">Cấp ${c.lv}</span>` : `<span class="lv" style="background:var(--paper-2)">Ngày ${w.day}</span>`}</div>`;
    }).join("") + (list.length > 200 ? `<div class="empty">… và ${list.length - 200} từ nữa, hãy tìm kiếm để lọc</div>` : "")
      : `<div class="empty">Chưa có từ nào ở mục này.</div>`;
  };
  $("#wq", v).addEventListener("input", (e) => { wordFilter.q = e.target.value; draw(); });
  $("#wlv", v).addEventListener("click", (e) => {
    const b = e.target.closest("[data-lv]"); if (!b) return;
    wordFilter.lv = b.dataset.lv;
    v.querySelectorAll("#wlv .chip").forEach((x) => x.classList.toggle("on", x === b));
    draw();
  });
  $("#wl", v).addEventListener("click", (e) => { const b = e.target.closest("[data-say]"); if (b) speak(BY_ID[b.dataset.say].w); });
  draw();
};

/* =========================================================
   Lộ trình
   ========================================================= */
const PHASES = [
  { from: 1, to: 60, when: "Tháng 1–2", title: "Nền tảng: 15 từ/ngày + ngữ pháp cơ bản",
    items: ["Mỗi ngày 1 miếng bánh trong app (~45 phút): ôn trộn, 15 từ mới, viết câu, đọc to, kiểm tra", "Ngữ pháp: 6 thì cơ bản, từ loại (danh/động/tính/trạng từ), cấu trúc câu", "Nghe Part 1–2: nghe câu ngắn rồi nhại lại (shadowing) 10 phút khi đi làm", "Cuối tuần: xem lại mục “Hay quên” trong Từ của tôi"] },
  { from: 61, to: 120, when: "Tháng 3–4", title: "Tăng tốc: cụm từ, Part 3–4, Part 5–6",
    items: ["Duy trì ôn hằng ngày; học thêm cụm từ hay đi cùng nhau (collocation)", "Nghe Part 3–4: hội thoại & bài nói ngắn, nghe trước câu hỏi", "Đọc Part 5–6: điền từ — tập nhận biết từ loại cần điền", "Nói: tự giới thiệu, trả lời 5 câu phỏng vấn IT thường gặp"] },
  { from: 121, to: 150, when: "Tháng 5", title: "Luyện đề theo từng Part",
    items: ["Mỗi ngày 1 đề nhỏ theo Part (20–30 câu)", "Cuối tuần: 1 đề full 2 tiếng, chấm và ghi lại lỗi sai", "Ghi các từ gặp trong đề mà chưa biết"] },
  { from: 151, to: 180, when: "Tháng 6", title: "Về đích: đề full & thi thật",
    items: ["2 đề full mỗi tuần, luyện giữ tốc độ phần Đọc trong 75 phút", "Ôn lại lỗi sai & mẹo bẫy thường gặp", "Đăng ký thi TOEIC Listening & Reading — mục tiêu 650+"] },
];
function currentPhase(dayN) { return PHASES.find((p) => dayN >= p.from && dayN <= p.to) || PHASES[PHASES.length - 1]; }
function viewRoadmap() {
  const dayN = C.diffDays(S.startDate, today()) + 1;
  const cur = currentPhase(dayN);
  return `
  <div class="section-title"><h2>Lộ trình 6 tháng</h2><span class="hand">Từ ~400 lên 650+ TOEIC</span></div>
  <div class="card" style="margin-bottom:14px">
    <b>Hôm nay là ngày thứ ${dayN}</b> kể từ khi bắt đầu (${esc(S.startDate)}). Mỗi ngày ~45–60 phút:
    <ul style="margin:8px 0 0;padding-left:20px;color:var(--ink-2)">
      <li><b>Sáng / đi đường (10′):</b> ôn trộn từ cũ</li>
      <li><b>Nghỉ trưa (15′):</b> học từ mới</li>
      <li><b>Tối sau khi các con ngủ (20–30′):</b> viết câu, đọc to, kiểm tra</li>
    </ul>
  </div>
  <div class="road">
    ${PHASES.map((p) => `<div class="card ${p === cur ? "cur" : ""}"><div class="when">${p.when}${p === cur ? " · đang ở đây" : ""}</div><h3>${esc(p.title)}</h3><ul>${p.items.map((i) => `<li>${esc(i)}</li>`).join("")}</ul></div>`).join("")}
  </div>
  <div class="card" style="margin-top:14px;font-size:14px;color:var(--ink-2)">
    <b style="color:var(--ink)">Vì sao cách này giúp nhớ lâu?</b><br>
    Tự nhớ lại (trước khi lật thẻ) mạnh hơn đọc lại; ôn giãn dần 1 → 3 → 7 → 14 → 30 ngày; ngày đầu lặp đến khi đúng; và luôn đặt từ vào câu của chính mình.
  </div>`;
}

/* =========================================================
   Cài đặt
   ========================================================= */
function viewSettings() {
  const s = S.settings;
  const standalone = window.navigator.standalone || matchMedia("(display-mode: standalone)").matches;
  const pushOk = "serviceWorker" in navigator && "PushManager" in window;
  return `
  <div class="section-title"><h2>Cài đặt</h2><span class="hand">thay đổi bất cứ lúc nào</span></div>
  <div class="settings">
    <section class="card">
      <h3>👤 Chung</h3>
      <div class="row"><label for="sName">Tên hiển thị</label><input class="input" id="sName" value="${esc(s.name)}" /></div>
      <div class="row"><label for="sNew">Số từ mới mỗi ngày</label>
        <select class="input" id="sNew">${[10, 15, 20].map((n) => `<option ${n == s.newPerDay ? "selected" : ""}>${n}</option>`).join("")}</select></div>
      <p class="help">Đổi số từ sẽ áp dụng từ ngày mai (kế hoạch hôm nay đã cố định).</p>
    </section>

    <section class="card">
      <h3>🔔 Giờ nhắc học</h3>
      <p class="help">Đến giờ mà chưa xong bài, iPhone sẽ nhận thông báo.</p>
      <div class="times" id="times">${s.reminders.map((r, i) => `<span class="timebox"><input type="time" value="${r}" data-i="${i}" /><button class="icon-btn" data-del="${i}" aria-label="Xóa">✕</button></span>`).join("")}</div>
      <div class="row"><button class="btn small ghost" id="addTime">+ Thêm giờ nhắc</button></div>
      <hr style="border:0;border-top:1px dashed var(--line);margin:14px 0">
      <div class="row"><label>Nhắc liên tục nếu chưa xong</label><label class="switch" style="min-width:0"><input type="checkbox" id="nagOn" ${s.nag.enabled ? "checked" : ""}><span></span></label></div>
      <div class="row"><label for="nagStart">Bắt đầu nhắc từ</label><input class="input" type="time" id="nagStart" value="${s.nag.start}" /></div>
      <div class="row"><label for="nagEvery">Nhắc lại mỗi</label><select class="input" id="nagEvery">${[15, 30, 60].map((n) => `<option value="${n}" ${n == s.nag.every ? "selected" : ""}>${n} phút</option>`).join("")}</select></div>
      <div class="row"><label for="nagEnd">Dừng nhắc lúc</label><input class="input" type="time" id="nagEnd" value="${s.nag.end}" /></div>
      <hr style="border:0;border-top:1px dashed var(--line);margin:14px 0">
      <div class="row"><label>Ngày nghỉ (không nhắc)</label>
        <div class="chips" id="offDays">${[1, 2, 3, 4, 5, 6, 0].map((d) => `<button class="chip ${s.offDays.includes(d) ? "on" : ""}" data-d="${d}">${DOW[d]}</button>`).join("")}</div></div>
      <div class="row"><button class="btn" id="saveRem">💾 Lưu cài đặt nhắc</button></div>
    </section>

    <section class="card">
      <h3>📲 Thông báo trên iPhone</h3>
      ${!standalone ? `<div class="status bad">Anh đang mở bằng trình duyệt. Để nhận thông báo: trong Safari bấm <b>Chia sẻ ⬆️ → Thêm vào MH chính</b>, rồi mở app từ biểu tượng 🍰 và vào lại đây.</div>` : ""}
      ${!pushOk ? `<div class="status bad" style="margin-top:8px">Thiết bị này chưa hỗ trợ thông báo đẩy (cần iOS 16.4 trở lên và mở từ màn hình chính).</div>` : ""}
      <div class="row"><button class="btn" id="pushOn" ${!pushOk || !connected() ? "disabled" : ""}>🔔 Bật thông báo</button><button class="btn ghost" id="pushTest" ${!connected() ? "disabled" : ""}>Gửi thử</button></div>
      <div class="status" id="pushStatus">${connected() ? (typeof Notification !== "undefined" ? "Quyền thông báo: " + Notification.permission : "") : "Cần kết nối máy chủ ở mục dưới trước."}</div>
    </section>

    <section class="card">
      <h3>🔗 Kết nối máy chủ (Cloudflare Worker)</h3>
      <p class="help">Dùng để đồng bộ tiến độ, gửi nhắc học và chấm câu bằng AI. Thông tin này chỉ lưu trên máy này.</p>
      <div class="row"><label for="cUrl">Địa chỉ Worker</label><input class="input" id="cUrl" placeholder="https://toeic-thuongloc.ten-anh.workers.dev" value="${esc(CONN.url)}" autocapitalize="off" autocorrect="off" /></div>
      <div class="row"><label for="cTok">Mã bí mật (APP_TOKEN)</label><input class="input" id="cTok" type="password" value="${esc(CONN.token)}" autocomplete="off" /></div>
      <div class="row"><button class="btn" id="cSave">Lưu & kiểm tra</button></div>
      <div class="status" id="cStatus">${connected() ? "Đã lưu kết nối." : "Chưa kết nối."}</div>
    </section>

    <section class="card">
      <h3>🔊 Giọng đọc</h3>
      <div class="row"><label for="sVoice">Giọng</label><select class="input" id="sVoice"><option value="">Tự chọn (tiếng Anh Mỹ)</option>${VOICES.map((v) => `<option ${v.name === s.voice ? "selected" : ""}>${esc(v.name)}</option>`).join("")}</select></div>
      <div class="row"><label for="sRate">Tốc độ</label><select class="input" id="sRate">${[[0.75, "Chậm"], [0.9, "Vừa"], [1, "Bình thường"]].map(([r, l]) => `<option value="${r}" ${r == s.rate ? "selected" : ""}>${l}</option>`).join("")}</select></div>
      <div class="row"><button class="btn small ghost" id="tryVoice">▶ Nghe thử</button></div>
      <p class="help">Nhận giọng nói: ${canListen ? "✅ có hỗ trợ trên trình duyệt này" : "❌ không hỗ trợ ở đây — nếu mở từ màn hình chính không dùng được mic, hãy mở bằng Safari"}.</p>
    </section>

    <section class="card">
      <h3>💾 Dữ liệu</h3>
      <div class="row"><button class="btn small ghost" id="exp">⬇️ Xuất file sao lưu</button><label class="btn small ghost" style="margin:0">⬆️ Nhập file<input type="file" id="imp" accept="application/json" hidden></label><button class="btn small ghost" id="reset" style="color:var(--bad)">Xóa toàn bộ tiến độ</button></div>
    </section>
  </div>`;
}
viewSettings.after = (v) => {
  const s = S.settings;
  $("#sName", v).addEventListener("change", (e) => { s.name = e.target.value.trim() || "Thương"; save(); renderSideUser(); toast("Đã lưu"); });
  $("#sNew", v).addEventListener("change", (e) => { s.newPerDay = Number(e.target.value); save(); toast("Áp dụng từ ngày mai"); });
  $("#sVoice", v).addEventListener("change", (e) => { s.voice = e.target.value; save(); });
  $("#sRate", v).addEventListener("change", (e) => { s.rate = Number(e.target.value); save(); });
  $("#tryVoice", v).addEventListener("click", () => speak("Hello! Let's learn fifteen new words today."));

  const times = $("#times", v);
  times.addEventListener("click", (e) => {
    const b = e.target.closest("[data-del]"); if (!b) return;
    b.parentElement.remove();
  });
  $("#addTime", v).addEventListener("click", () => {
    const span = document.createElement("span");
    span.className = "timebox";
    span.innerHTML = `<input type="time" value="19:00" /><button class="icon-btn" data-del aria-label="Xóa">✕</button>`;
    times.appendChild(span);
  });
  $("#offDays", v).addEventListener("click", (e) => { const b = e.target.closest("[data-d]"); if (b) b.classList.toggle("on"); });
  $("#saveRem", v).addEventListener("click", () => {
    const rs = [...times.querySelectorAll("input[type=time]")].map((i) => i.value).filter(Boolean);
    s.reminders = [...new Set(rs)].sort();
    s.nag = { enabled: $("#nagOn", v).checked, start: $("#nagStart", v).value || "20:00", every: Number($("#nagEvery", v).value), end: $("#nagEnd", v).value || "23:00" };
    if (s.nag.end <= s.nag.start) { toast("Giờ dừng phải sau giờ bắt đầu"); return; }
    s.offDays = [...v.querySelectorAll("#offDays .chip.on")].map((b) => Number(b.dataset.d));
    save();
    toast(connected() ? "Đã lưu và đồng bộ lên máy chủ ✓" : "Đã lưu (chưa kết nối máy chủ nên chưa nhắc được)");
  });

  $("#cSave", v).addEventListener("click", async () => {
    CONN.url = $("#cUrl", v).value.trim().replace(/\/+$/, "");
    CONN.token = $("#cTok", v).value.trim();
    localStorage.setItem(LS_CONN, JSON.stringify(CONN));
    const st = $("#cStatus", v);
    st.className = "status"; st.textContent = "Đang kiểm tra...";
    try {
      const r = await api("/api/ping");
      st.className = "status ok";
      st.textContent = "✅ Kết nối thành công" + (r.data.gemini ? " · AI chấm câu sẵn sàng" : " · ⚠️ chưa cài GEMINI_API_KEY");
      const changed = await pullState();
      if (changed) { toast("Đã tải tiến độ từ máy chủ"); }
      else pushState(true);
      setTimeout(route, 900);
    } catch (e) {
      st.className = "status bad";
      st.textContent = "❌ " + e.message;
    }
  });

  $("#pushOn", v).addEventListener("click", enablePush);
  $("#pushTest", v).addEventListener("click", async () => {
    try {
      const r = await api("/api/test-push", { method: "POST" });
      toast(r.data.ok ? "Đã gửi — xem thông báo nhé" : (r.data.error || "Gửi không thành công"));
    } catch (e) { toast("Lỗi: " + e.message); }
  });

  $("#exp", v).addEventListener("click", () => {
    const blob = new Blob([JSON.stringify(S)], { type: "application/json" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `toeic-thuongloc-${today()}.json`;
    a.click();
  });
  $("#imp", v).addEventListener("change", async (e) => {
    const f = e.target.files[0]; if (!f) return;
    try {
      const data = JSON.parse(await f.text());
      if (!data.version || !data.cards) throw new Error("File không đúng định dạng");
      S = data; save(); toast("Đã nhập dữ liệu"); route();
    } catch (err) { toast("Lỗi: " + err.message); }
  });
  $("#reset", v).addEventListener("click", () => {
    if (!confirm("Xóa toàn bộ tiến độ học? Không thể hoàn tác.")) return;
    if (!confirm("Chắc chắn chứ anh? Toàn bộ từ đã học sẽ mất.")) return;
    const keep = S.settings;
    S = C.newState(today()); S.settings = keep; save(); pushState(true); toast("Đã xóa"); location.hash = "#/";
  });
};

function urlB64ToUint8(b64) {
  const pad = "=".repeat((4 - (b64.length % 4)) % 4);
  const raw = atob((b64 + pad).replace(/-/g, "+").replace(/_/g, "/"));
  return Uint8Array.from(raw, (c) => c.charCodeAt(0));
}
async function enablePush() {
  const st = $("#pushStatus");
  try {
    const perm = await Notification.requestPermission();
    if (perm !== "granted") { st.className = "status bad"; st.textContent = "Anh chưa cho phép thông báo. Vào Cài đặt iPhone → Thông báo → Miếng Bánh để bật."; return; }
    const reg = await navigator.serviceWorker.ready;
    const { data } = await api("/api/vapid");
    let sub = await reg.pushManager.getSubscription();
    if (sub) await sub.unsubscribe().catch(() => {});
    sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: urlB64ToUint8(data.publicKey) });
    await api("/api/subscribe", { method: "POST", body: JSON.stringify({ subscription: sub.toJSON() }) });
    S.settings.push = true; save();
    st.className = "status ok"; st.textContent = "✅ Đã bật thông báo. Bấm “Gửi thử” để kiểm tra.";
  } catch (e) {
    st.className = "status bad"; st.textContent = "❌ " + e.message;
  }
}

/* =========================================================
   Màn hình học
   ========================================================= */
const study = $("#study");
let studyCtx = null;
function openStudy(title, onClose) {
  study.hidden = false;
  document.body.style.overflow = "hidden";
  studyCtx = { title, onClose };
  study.innerHTML = `<div class="study-top"><button class="x" id="sx" aria-label="Đóng">✕</button><span class="ttl">${esc(title)}</span><div class="bar"><i id="sbar" style="width:0%"></i></div><span class="cnt" id="scnt"></span></div><div class="study-body" id="sb"></div>`;
  $("#sx").addEventListener("click", closeStudy);
  return $("#sb");
}
function setProgress(done, total) {
  $("#sbar").style.width = (total ? (done / total) * 100 : 0) + "%";
  $("#scnt").textContent = `${done}/${total}`;
}
function closeStudy() {
  try { speechSynthesis.cancel(); } catch {}
  study.hidden = true;
  study.innerHTML = "";
  document.body.style.overflow = "";
  const cb = studyCtx && studyCtx.onClose;
  studyCtx = null;
  if (cb) cb();
  route();
}
function completeStep(id) {
  const t = today();
  const day = S.days[t];
  day.steps[id] = true;
  if (C.stepsDone(day) === C.STEPS.length) { day.done = true; day.doneAt = Date.now(); }
  save();
  return day;
}
function stepDoneScreen(body, id) {
  const day = S.days[today()];
  const n = C.stepsDone(day);
  const next = C.nextStep(day);
  setProgress(1, 1);
  if (day.done) {
    body.innerHTML = `<div class="card celebrate"><div class="big">🎂</div><h2>Hoàn thành 100%!</h2>
      <p>Anh đã ăn hết miếng bánh hôm nay. Chuỗi: <b>🔥 ${C.streak(S, today())} ngày</b>.<br>Nghỉ ngơi với gia đình thôi — mai mình ăn miếng mới nhé!</p>
      <div class="actions"><button class="btn" id="fin">Về trang chủ</button></div></div>`;
    try { navigator.vibrate && navigator.vibrate([60, 40, 60]); } catch {}
  } else {
    body.innerHTML = `<div class="card celebrate"><div class="big">✅</div><h2>Xong phần ${n}/${C.STEPS.length}</h2>
      <p>${next ? `Phần tiếp theo: <b>${next.icon} ${next.name}</b> (~${next.mins} phút)` : ""}</p>
      <div class="actions">${next ? `<button class="btn" id="goNext">Học tiếp ngay</button>` : ""}<button class="btn ghost" id="fin">Để lát nữa</button></div></div>`;
  }
  $("#fin").addEventListener("click", closeStudy);
  const gn = $("#goNext");
  if (gn) gn.addEventListener("click", () => { study.hidden = true; startStep(next.id); });
}
function startStep(id) {
  ({ review: runReview, new: runNew, write: runWrite, speak: runSpeak, quiz: runQuiz })[id]();
}

/* ---------- Phần 1: Ôn trộn ---------- */
function runReview(extra = false) {
  const t = today();
  const day = S.days[t];
  const ids = extra ? C.shuffle(Object.keys(S.cards).map(Number)).slice(0, 20) : day.plan.review.slice();
  const body = openStudy(extra ? "Ôn thêm" : "Phần 1 · Ôn trộn");
  const queue = ids.map((id, i) => ({ id, mode: i % 2 ? "type" : "recall", first: true }));
  const total = ids.length;
  const okSet = new Set();
  const graded = new Set();
  if (!extra) {
    const p = (day.progress.review = day.progress.review || { ok: [], graded: [] });
    p.ok.forEach((id) => okSet.add(id));
    (p.graded || []).forEach((id) => graded.add(id));
  }
  let q = queue.filter((x) => !okSet.has(x.id));
  const show = () => {
    setProgress(okSet.size, total);
    if (!q.length) {
      if (extra) { body.innerHTML = `<div class="card celebrate"><div class="big">💪</div><h2>Ôn thêm xong!</h2><div class="actions"><button class="btn" id="fin">Đóng</button></div></div>`; $("#fin").onclick = closeStudy; return; }
      completeStep("review");
      return stepDoneScreen(body, "review");
    }
    const item = q[0];
    const w = BY_ID[item.id];
    const mark = (ok) => {
      q.shift();
      if (!extra && !graded.has(item.id)) {
        C.gradeCard(S, item.id, ok, t);
        graded.add(item.id);
        day.progress.review.graded = [...graded];
      }
      if (ok) { okSet.add(item.id); if (!extra) { day.progress.review.ok = [...okSet]; } }
      else q.push({ ...item, first: false, mode: "type" }); // quên → gõ lại ở cuối hàng
      save({ sync: false });
      show();
    };
    if (item.mode === "recall") {
      body.innerHTML = `<div class="sub" style="text-align:center">Nhớ nghĩa của từ này?</div>
        <div class="card flash"><div class="word">${esc(w.w)}</div><div class="ipa">${esc(w.ipa)}</div><span class="pos">${esc(w.pos)}</span>
        <div id="back" hidden><div class="mean">${esc(w.vi)}</div><div class="ex">${highlight(w)}</div><div class="exvi">${esc(w.exvi)}</div></div>
        <div class="speakrow"><button class="btn small ghost" id="sayW">🔊 Nghe</button></div></div>
        <div class="actions" id="a1"><button class="btn dark" id="flip">Lật thẻ — xem nghĩa</button></div>
        <div class="actions two" id="a2" hidden><button class="btn ghost" id="forgot">😕 Quên</button><button class="btn green" id="remember">😊 Nhớ</button></div>`;
      $("#sayW").onclick = () => speak(w.w);
      speak(w.w);
      $("#flip").onclick = () => { $("#back").hidden = false; $("#a1").hidden = true; $("#a2").hidden = false; };
      $("#forgot").onclick = () => mark(false);
      $("#remember").onclick = () => mark(true);
    } else {
      typeCard(body, w, "Gõ từ tiếng Anh có nghĩa:", (firstTry) => mark(firstTry));
    }
  };
  show();
}
function startExtra() { runReview(true); }

/** Thẻ gõ từ: hiện nghĩa + câu có chỗ trống → gõ từ. cb(firstTry) gọi khi gõ đúng. */
function typeCard(body, w, prompt, cb) {
  let tries = 0;
  const blank = C.blankSentence(w);
  body.innerHTML = `<div class="sub" style="text-align:center">${esc(prompt)}</div>
    <div class="card flash"><div class="mean" style="margin:0">${esc(w.vi)}</div><span class="pos">${esc(w.pos)}</span>
    ${blank ? `<div class="ex">${esc(blank)}</div>` : ""}<div class="exvi">${esc(w.exvi)}</div>
    <div class="hint">Gợi ý: ${w.w.length} ký tự, bắt đầu bằng “${esc(w.w[0])}”</div></div>
    <input class="input typein" id="ti" autocomplete="off" autocapitalize="off" autocorrect="off" spellcheck="false" placeholder="gõ từ tiếng Anh..." />
    <div id="fb"></div>
    <div class="actions"><button class="btn" id="chk">Kiểm tra</button></div>`;
  const inp = $("#ti");
  setTimeout(() => inp.focus(), 50);
  const check = () => {
    const val = inp.value;
    if (!val.trim()) return;
    if (C.typedOk(val, w.w)) {
      speak(w.w);
      $("#fb").innerHTML = `<div class="feedback ok"><b>✓ Chính xác!</b>${esc(w.w)} ${esc(w.ipa)}</div>`;
      $("#chk").outerHTML = `<button class="btn green" id="nx">Tiếp →</button>`;
      $("#nx").onclick = () => cb(tries === 0);
      $("#nx").focus();
    } else {
      tries++;
      $("#fb").innerHTML = `<div class="feedback bad"><b>Chưa đúng.</b>Đáp án: <b style="display:inline">${esc(w.w)}</b> — anh gõ lại cho thuộc nhé.</div>`;
      inp.value = ""; inp.focus();
      speak(w.w);
    }
  };
  $("#chk").onclick = check;
  inp.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); const nx = $("#nx"); nx ? nx.click() : check(); } });
}

/* ---------- Phần 2: Học từ mới ---------- */
function runNew() {
  const t = today();
  const day = S.days[t];
  const ids = day.plan.newIds;
  const body = openStudy("Phần 2 · Từ mới");
  if (!ids.length) {
    completeStep("new");
    body.innerHTML = `<div class="card celebrate"><div class="big">🧘</div><h2>Hôm nay tạm dừng từ mới</h2><p>Anh đang có nhiều từ cần ôn. Phần này được tính là xong.</p><div class="actions"><button class="btn" id="fin">Tiếp</button></div></div>`;
    $("#fin").onclick = () => stepDoneScreen(body, "new");
    return;
  }
  const p = (day.progress.new = day.progress.new || { i: 0, phase: "learn", mastered: [] });
  const total = ids.length * 2;
  const dotRow = (cur) => `<div class="dots">${ids.map((_, i) => `<i class="${i < cur ? "on" : i === cur ? "cur" : ""}"></i>`).join("")}</div>`;

  const learnWord = () => {
    if (p.i >= ids.length) { p.phase = "drill"; save({ sync: false }); return drill(); }
    setProgress(p.i, total);
    const w = BY_ID[ids[p.i]];
    let sub = 0; // 0 thẻ, 1 đọc, 2 gõ
    const next = () => { sub++; render(); };
    const render = () => {
      if (sub === 0) {
        body.innerHTML = `${dotRow(p.i)}<div class="sub" style="text-align:center">Từ ${p.i + 1}/${ids.length} · Xem & nghe</div>
          <div class="card flash tape" style="--tape:#e1d8f4"><div class="word">${esc(w.w)}</div><div class="ipa">${esc(w.ipa)}</div><span class="pos">${esc(w.pos)}</span>
          <div class="mean">${esc(w.vi)}</div><div class="ex">${highlight(w)}</div><div class="exvi">${esc(w.exvi)}</div>
          <div class="speakrow"><button class="btn small ghost" id="sw">🔊 Từ</button><button class="btn small ghost" id="ss">🔊 Câu</button><button class="btn small ghost" id="sl">🐢 Câu chậm</button></div></div>
          <div class="actions"><button class="btn" id="go">Tôi đã nghe → Đọc to</button></div>`;
        $("#sw").onclick = () => speak(w.w);
        $("#ss").onclick = () => speak(w.ex);
        $("#sl").onclick = () => speak(w.ex, 0.7);
        speak(w.w);
        $("#go").onclick = next;
      } else if (sub === 1) {
        speakWordCard(body, w, dotRow(p.i), next);
      } else {
        typeCard(body, w, `Từ ${p.i + 1}/${ids.length} · Gõ lại từ vừa học`, () => {
          p.i++; save({ sync: false }); learnWord();
        });
        body.insertAdjacentHTML("afterbegin", dotRow(p.i));
      }
    };
    render();
  };

  // Vòng "thành thạo": gõ lại tất cả theo thứ tự trộn, sai thì quay lại cuối hàng đến khi đúng hết
  const drill = () => {
    const mastered = new Set(p.mastered);
    let q = C.shuffle(ids.filter((id) => !mastered.has(id)));
    const one = () => {
      setProgress(ids.length + mastered.size, total);
      if (!q.length) {
        ids.forEach((id) => C.learnCard(S, id, t));
        completeStep("new");
        return stepDoneScreen(body, "new");
      }
      const id = q.shift();
      typeCard(body, BY_ID[id], `Vòng thành thạo · còn ${q.length + 1} từ`, (first) => {
        if (first) { mastered.add(id); p.mastered = [...mastered]; save({ sync: false }); }
        else q.push(id); // sai → lặp lại đến khi đúng ngay lần đầu
        one();
      });
    };
    body.innerHTML = `<div class="card celebrate"><div class="big">🎯</div><h2>Vòng thành thạo</h2><p>Gõ lại ${ids.length} từ theo thứ tự xáo trộn. Từ nào sai sẽ quay lại cho đến khi anh gõ đúng ngay lần đầu.</p><div class="actions"><button class="btn" id="st">Bắt đầu</button></div></div>`;
    $("#st").onclick = one;
  };

  if (p.phase === "drill") drill(); else learnWord();
}

/** Đọc to một từ (nhận giọng). Không hỗ trợ mic → đọc 3 lần tự xác nhận. */
function speakWordCard(body, w, header, next) {
  let fails = 0;
  body.innerHTML = `${header}<div class="sub" style="text-align:center">Đọc to từ này</div>
    <div class="card flash"><div class="word">${esc(w.w)}</div><div class="ipa">${esc(w.ipa)}</div><div class="mean" style="font-size:16px">${esc(w.vi)}</div>
    <div class="speakrow"><button class="btn small ghost" id="sw">🔊 Nghe mẫu</button></div>
    <div style="margin-top:14px">${canListen ? `<button class="mic" id="mic" aria-label="Bấm để nói">🎤</button>` : ""}</div>
    <div class="heard" id="heard">${canListen ? "Bấm micro rồi đọc to" : "Máy này không nhận giọng được — anh đọc to 3 lần rồi bấm nút dưới"}</div></div>
    <div id="fb"></div>
    <div class="actions">${canListen ? `<button class="btn ghost" id="skip" hidden>Bỏ qua (tôi đã đọc to)</button>` : `<button class="btn" id="self">✓ Tôi đã đọc to 3 lần</button>`}</div>`;
  $("#sw").onclick = () => speak(w.w);
  speak(w.w);
  if (!canListen) { $("#self").onclick = next; return; }
  $("#skip").onclick = next;
  const mic = $("#mic");
  mic.onclick = () => {
    mic.classList.add("listening");
    $("#heard").textContent = "Đang nghe...";
    listen((alts) => {
      mic.classList.remove("listening");
      $("#heard").textContent = "Nghe được: “" + alts[0] + "”";
      if (C.spokenWordOk(alts, w.w)) {
        $("#fb").innerHTML = `<div class="feedback ok"><b>🎉 Phát âm tốt!</b></div>`;
        setTimeout(next, 700);
      } else {
        fails++;
        $("#fb").innerHTML = `<div class="feedback bad"><b>Thử lại nhé.</b>Nghe mẫu rồi đọc chậm, rõ từng âm.</div>`;
        if (fails >= 3) $("#skip").hidden = false;
      }
    }, (err) => {
      mic.classList.remove("listening");
      if (err === "not-allowed" || err === "service-not-allowed") { $("#heard").textContent = "Chưa cho phép micro. Vào Cài đặt iPhone → Safari → Micro."; $("#skip").hidden = false; }
      else if (err === "unsupported") { $("#skip").hidden = false; }
      else if (err) { $("#heard").textContent = "Không nghe rõ, bấm micro và thử lại."; fails++; if (fails >= 3) $("#skip").hidden = false; }
    });
  };
}

/* ---------- Phần 3: Viết câu ---------- */
function runWrite() {
  const t = today();
  const day = S.days[t];
  const ids = day.plan.writeIds;
  const body = openStudy("Phần 3 · Viết câu");
  const p = (day.progress.write = day.progress.write || { i: 0 });
  const one = () => {
    setProgress(p.i, ids.length);
    if (p.i >= ids.length) { completeStep("write"); return stepDoneScreen(body, "write"); }
    const w = BY_ID[ids[p.i]];
    body.innerHTML = `<div class="sub" style="text-align:center">Câu ${p.i + 1}/${ids.length} · Viết 1 câu về cuộc sống/công việc của anh</div>
      <div class="card flash" style="min-height:0"><div class="word" style="font-size:30px">${esc(w.w)}</div><div class="ipa">${esc(w.ipa)}</div><div class="mean" style="font-size:17px">${esc(w.vi)}</div>
      <div class="ex" style="font-size:14px">Ví dụ: ${highlight(w)}</div></div>
      <textarea class="input" id="ta" rows="3" placeholder="Ví dụ: I usually ... (ít nhất 5 từ, không chép câu mẫu)" style="margin-top:12px;font-size:17px" autocapitalize="sentences"></textarea>
      <div id="fb"></div>
      <div class="actions"><button class="btn" id="g">${connected() ? "🤖 Chấm bằng AI" : "Kiểm tra"}</button></div>`;
    const ta = $("#ta");
    setTimeout(() => ta.focus(), 50);
    $("#g").onclick = async () => {
      const sentence = ta.value.trim();
      if (!sentence) return;
      const btn = $("#g");
      btn.disabled = true; btn.textContent = "Đang chấm...";
      let r = null, offline = false;
      if (connected()) {
        try {
          const res = await api("/api/grade", { method: "POST", body: JSON.stringify({ word: w.w, meaning: w.vi, sentence, example: w.ex }) });
          r = res.data;
          if (r.error) throw new Error(r.error);
        } catch (e) { r = null; offline = true; console.warn(e); }
      }
      if (!r) { r = C.offlineSentenceCheck(sentence, w.w, w.ex); offline = true; }
      S.writes.push({ d: t, w: w.w, s: sentence, score: r.score ?? null, pass: !!r.pass });
      const fixed = r.corrected && C.norm(r.corrected) !== C.norm(sentence);
      $("#fb").innerHTML = `<div class="feedback ${r.pass ? "ok" : "bad"}">
        <b>${r.pass ? "✓ Đạt" : "✗ Chưa đạt"}${r.score != null ? ` · ${r.score}/10` : ""}${offline ? " · chấm offline" : ""}</b>
        ${fixed ? `<div>Sửa lại: <i>${esc(r.corrected)}</i> <button class="icon-btn" data-say="c" style="width:28px;height:28px;font-size:13px">🔊</button></div>` : ""}
        ${r.better ? `<div>Tự nhiên hơn: <i>${esc(r.better)}</i> <button class="icon-btn" data-say="b" style="width:28px;height:28px;font-size:13px">🔊</button></div>` : ""}
        <div style="margin-top:4px">${esc(r.explain || "")}</div></div>`;
      $("#fb").querySelectorAll("[data-say]").forEach((b) => b.onclick = () => speak(b.dataset.say === "c" ? r.corrected : r.better));
      if (r.pass) {
        btn.outerHTML = `<button class="btn green" id="nx">Câu tiếp →</button>`;
        $("#nx").onclick = () => { p.i++; save(); one(); };
      } else {
        btn.disabled = false; btn.textContent = "Viết lại & chấm lại";
        ta.focus();
      }
      save({ sync: false });
    };
  };
  one();
}

/* ---------- Phần 4: Đọc to câu ---------- */
function runSpeak() {
  const t = today();
  const day = S.days[t];
  const ids = day.plan.speakIds;
  const body = openStudy("Phần 4 · Đọc to");
  const p = (day.progress.speak = day.progress.speak || { i: 0 });
  const one = () => {
    setProgress(p.i, ids.length);
    if (p.i >= ids.length) { completeStep("speak"); return stepDoneScreen(body, "speak"); }
    const w = BY_ID[ids[p.i]];
    let fails = 0;
    const next = () => { p.i++; save({ sync: false }); one(); };
    const words = w.ex.split(/\s+/);
    body.innerHTML = `<div class="sub" style="text-align:center">Câu ${p.i + 1}/${ids.length} · Nghe rồi đọc to cả câu</div>
      <div class="card flash"><div class="ex words-colored" id="sent" style="font-size:22px;font-weight:600;line-height:1.5">${words.map((x) => `<span>${esc(x)}</span>`).join(" ")}</div>
      <div class="exvi">${esc(w.exvi)}</div>
      <div class="speakrow"><button class="btn small ghost" id="s1">🔊 Nghe</button><button class="btn small ghost" id="s2">🐢 Chậm</button></div>
      <div style="margin-top:14px">${canListen ? `<button class="mic" id="mic">🎤</button>` : ""}</div>
      <div class="heard" id="heard">${canListen ? "Bấm micro và đọc cả câu" : "Đọc to câu 3 lần rồi bấm nút dưới"}</div></div>
      <div id="fb"></div>
      <div class="actions">${canListen ? `<button class="btn ghost" id="skip" hidden>Bỏ qua (tôi đã đọc to)</button>` : `<button class="btn" id="self">✓ Tôi đã đọc to 3 lần</button>`}</div>`;
    $("#s1").onclick = () => speak(w.ex);
    $("#s2").onclick = () => speak(w.ex, 0.7);
    speak(w.ex);
    if (!canListen) { $("#self").onclick = next; return; }
    $("#skip").onclick = next;
    const mic = $("#mic");
    mic.onclick = () => {
      mic.classList.add("listening");
      $("#heard").textContent = "Đang nghe...";
      listen((alts) => {
        mic.classList.remove("listening");
        const m = C.sentenceMatch(alts, w.ex);
        // tô màu từng từ
        const spans = $("#sent").querySelectorAll("span");
        let k = 0;
        spans.forEach((sp) => {
          const has = C.norm(sp.textContent).replace(/-/g, " ").split(" ").filter(Boolean);
          const ok = has.every(() => m.marks[k++]);
          sp.className = ok ? "hit" : "miss";
        });
        $("#heard").textContent = "Nghe được: “" + alts[0] + "”";
        const pct = Math.round(m.ratio * 100);
        if (m.ratio >= 0.75) {
          $("#fb").innerHTML = `<div class="feedback ok"><b>🎉 Tốt lắm! Khớp ${pct}%</b></div><div class="actions"><button class="btn green" id="nx">Câu tiếp →</button></div>`;
          $("#nx").onclick = next;
        } else {
          fails++;
          $("#fb").innerHTML = `<div class="feedback bad"><b>Khớp ${pct}% — cần 75%.</b>Các từ màu đỏ chưa rõ. Nghe chậm rồi đọc lại.</div>`;
          if (fails >= 3) $("#skip").hidden = false;
        }
      }, (err) => {
        mic.classList.remove("listening");
        if (err === "not-allowed" || err === "service-not-allowed") { $("#heard").textContent = "Chưa cho phép micro."; $("#skip").hidden = false; }
        else if (err) { $("#heard").textContent = "Không nghe rõ, thử lại nhé."; fails++; if (fails >= 3) $("#skip").hidden = false; }
      });
    };
  };
  one();
}

/* ---------- Phần 5: Kiểm tra nhanh ---------- */
function runQuiz() {
  const t = today();
  const day = S.days[t];
  const body = openStudy("Phần 5 · Kiểm tra");
  if (!day.progress.quiz) day.progress.quiz = { qs: C.buildQuiz(WORDS, BY_ID, day.plan, S), i: 0, score: 0, retry: [] };
  const p = day.progress.quiz;
  save({ sync: false });
  const all = () => p.qs.concat(p.retry);
  const one = () => {
    const list = all();
    setProgress(Math.min(p.i, list.length), list.length);
    if (p.i >= list.length) {
      completeStep("quiz");
      body.innerHTML = `<div class="card celebrate"><div class="big">📝</div><h2>Đúng ${p.score}/${p.qs.length} ngay lần đầu</h2><p>${p.score >= 8 ? "Xuất sắc!" : "Các từ sai đã được đưa về lịch ôn ngày mai."}</p><div class="actions"><button class="btn" id="nx">Tiếp</button></div></div>`;
      $("#nx").onclick = () => stepDoneScreen(body, "quiz");
      return;
    }
    const q = list[p.i];
    const isRetry = p.i >= p.qs.length;
    const w = BY_ID[q.id];
    const opts = q.options.map((id) => BY_ID[id]);
    let prompt = "", optText;
    if (q.type === "en2vi") { prompt = `<div class="word">${esc(w.w)}</div><div class="ipa">${esc(w.ipa)}</div><div class="hint">Chọn nghĩa đúng</div>`; optText = (o) => o.vi; }
    else if (q.type === "vi2en") { prompt = `<div class="mean" style="margin:0">${esc(w.vi)}</div><div class="hint">Chọn từ tiếng Anh đúng</div>`; optText = (o) => o.w; }
    else if (q.type === "blank") { prompt = `<div class="ex" style="font-size:19px">${esc(C.blankSentence(w))}</div><div class="exvi">${esc(w.exvi)}</div><div class="hint">Chọn từ điền vào chỗ trống</div>`; optText = (o) => o.w; }
    else { prompt = `<button class="mic" id="play" style="font-size:30px">🔊</button><div class="hint">Nghe và chọn nghĩa đúng</div>`; optText = (o) => o.vi; }
    body.innerHTML = `<div class="sub" style="text-align:center">${isRetry ? "Làm lại câu sai" : `Câu ${p.i + 1}/${p.qs.length}`}</div>
      <div class="card flash" style="min-height:180px">${prompt}</div>
      <div class="opts">${opts.map((o) => `<button class="opt" data-id="${o.id}">${esc(optText(o))}</button>`).join("")}</div><div id="fb"></div>`;
    if (q.type === "listen") { $("#play").onclick = () => speak(w.w); speak(w.w); }
    body.querySelectorAll(".opt").forEach((b) => b.onclick = () => {
      const ok = Number(b.dataset.id) === w.id;
      body.querySelectorAll(".opt").forEach((x) => { x.disabled = true; if (Number(x.dataset.id) === w.id) x.classList.add("right"); });
      if (!ok) b.classList.add("wrong");
      if (!isRetry) {
        if (ok) p.score++;
        else {
          p.retry.push({ ...q, options: C.shuffle(q.options) });
          if (S.cards[w.id] && S.cards[w.id].lv > 1) C.gradeCard(S, w.id, false, t);
        }
      } else if (!ok) p.retry.push({ ...q, options: C.shuffle(q.options) });
      if (q.type !== "listen") speak(w.w);
      $("#fb").innerHTML = `<div class="feedback ${ok ? "ok" : "bad"}"><b>${ok ? "✓ Đúng" : "✗ Sai"}</b>${esc(w.w)} ${esc(w.ipa)} — ${esc(w.vi)}</div><div class="actions"><button class="btn" id="nx">Tiếp →</button></div>`;
      $("#nx").onclick = () => { p.i++; save({ sync: false }); one(); };
      save({ sync: false });
    });
  };
  one();
}

/* =========================================================
   Khởi động
   ========================================================= */
async function boot() {
  loadLocal();
  $("#view").innerHTML = `<div class="empty">Đang tải kho từ...</div>`;
  try {
    WORDS = await (await fetch("data/words.json", { cache: "no-cache" })).json();
  } catch {
    $("#view").innerHTML = `<div class="empty">Không tải được dữ liệu từ vựng. Kiểm tra mạng rồi mở lại.</div>`;
    return;
  }
  BY_ID = Object.fromEntries(WORDS.map((w) => [w.id, w]));
  route();
  if (await pullState()) route();
  if ("serviceWorker" in navigator) navigator.serviceWorker.register("sw.js").catch((e) => console.warn("sw", e));
  // sang ngày mới khi app vẫn mở
  let lastDay = today();
  document.addEventListener("visibilitychange", async () => {
    if (document.visibilityState !== "visible") return;
    if (await pullState()) route();
    if (today() !== lastDay && study.hidden) { lastDay = today(); route(); }
  });
}
boot();
