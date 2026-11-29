import * as C from "./core.js";

/* =========================================================
   Trạng thái & lưu trữ
   ========================================================= */
const LS_STATE = "tl_state_v1";
const LS_CONN = "tl_conn_v1";
let WORDS = [];
let BY_ID = {};
let S = null;
let CONN = { url: "", token: "" };
const today = () => C.dateKey();

function loadLocal() {
  try { S = JSON.parse(localStorage.getItem(LS_STATE)); } catch { S = null; }
  if (!S || !S.version) S = C.newState(today());
  normalize();
  try { CONN = { ...CONN, ...JSON.parse(localStorage.getItem(LS_CONN) || "{}") }; } catch {}
}
function normalize() {
  S.settings = { ...C.DEFAULT_SETTINGS, ...(S.settings || {}), nag: { ...C.DEFAULT_SETTINGS.nag, ...((S.settings || {}).nag || {}) } };
  S.writes = S.writes || [];
  S.songs = S.songs || [];
  S.best = S.best || {};
}
function save({ sync = true } = {}) {
  S.updatedAt = Date.now();
  S.settings.tzOffset = -new Date().getTimezoneOffset();
  pruneOld();
  localStorage.setItem(LS_STATE, JSON.stringify(S));
  if (sync) pushSoon();
}
function pruneOld() {
  const cut = C.addDays(today(), -14);
  for (const [k, d] of Object.entries(S.days)) if (k < cut && d.plan) { delete d.plan; delete d.progress; }
  if (S.writes.length > 300) S.writes = S.writes.slice(-300);
}

/* ---------- đồng bộ với Worker ---------- */
const connected = () => !!(CONN.url && CONN.token);
async function api(path, opts = {}) {
  const url = CONN.url.replace(/\/+$/, "") + path;
  const res = await fetch(url, { ...opts, headers: { "Content-Type": "application/json", Authorization: "Bearer " + CONN.token, ...(opts.headers || {}) } });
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
      S = r.data.server.state; normalize();
      localStorage.setItem(LS_STATE, JSON.stringify(S));
      toast("Đã lấy tiến độ mới hơn từ thiết bị khác");
      if (study.hidden) route();
    }
  } catch (e) { console.warn("sync", e); }
}
async function pullState() {
  if (!connected()) return false;
  try {
    const r = await api("/api/state");
    const srv = r.data;
    if (srv && srv.state && srv.updatedAt > (S.updatedAt || 0)) {
      S = srv.state; normalize();
      localStorage.setItem(LS_STATE, JSON.stringify(S));
      return true;
    }
    if (!srv || !srv.state || srv.updatedAt < (S.updatedAt || 0)) pushState(true);
  } catch (e) { console.warn("pull", e); }
  return false;
}

/* =========================================================
   Âm thanh
   ========================================================= */
let VOICES = [];
function loadVoices() {
  if (!("speechSynthesis" in window)) return;
  VOICES = speechSynthesis.getVoices().filter((v) => /^en[-_]/i.test(v.lang));
}
if ("speechSynthesis" in window) { loadVoices(); speechSynthesis.onvoiceschanged = loadVoices; }
function pickVoice(alt = false) {
  if (S.settings.voice && !alt) { const v = VOICES.find((x) => x.name === S.settings.voice); if (v) return v; }
  const us = VOICES.filter((v) => /en-US/i.test(v.lang));
  const pool = us.length ? us : VOICES;
  if (alt) return pool.find((v) => /Aaron|Fred|Alex|Daniel|Guy|Male|David/i.test(v.name)) || pool[1] || pool[0];
  return pool.find((v) => /Samantha|Ava|Allison|Google US|Aria|Jenny/i.test(v.name)) || pool[0];
}
function speak(text, rate, alt = false) {
  return new Promise((resolve) => {
    if (!("speechSynthesis" in window) || !text) return resolve();
    speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(text);
    const v = pickVoice(alt);
    if (v) u.voice = v;
    u.lang = (v && v.lang) || "en-US";
    u.rate = rate || Number(S.settings.rate) || 0.9;
    let done = false;
    const fin = () => { if (!done) { done = true; resolve(); } };
    u.onend = fin; u.onerror = fin;
    speechSynthesis.speak(u);
    setTimeout(fin, 800 + text.length * 110);
  });
}
const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
const canListen = !!SR;
function listen(onResult, onEnd, { long = false } = {}) {
  if (!SR) { onEnd && onEnd("unsupported"); return null; }
  try { speechSynthesis && speechSynthesis.cancel(); } catch {}
  const r = new SR();
  r.lang = "en-US";
  r.interimResults = false;
  r.maxAlternatives = long ? 1 : 5;
  r.continuous = long;
  let got = false;
  const parts = [];
  r.onresult = (e) => {
    got = true;
    if (long) {
      for (let i = e.resultIndex || 0; i < e.results.length; i++) parts[i] = e.results[i][0].transcript;
      return;
    }
    const alts = [];
    for (const res of e.results) for (let i = 0; i < res.length; i++) alts.push(res[i].transcript);
    onResult(alts);
  };
  r.onerror = (e) => { onEnd && onEnd(e.error || "error"); };
  r.onend = () => {
    if (long && got) onResult([parts.filter(Boolean).join(" ")]);
    else if (!got) onEnd && onEnd("nomatch");
  };
  try { r.start(); } catch { onEnd && onEnd("error"); }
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
const yg = (w) => `https://youglish.com/pronounce/${encodeURIComponent(w.w)}/english/us`;
const DOW = ["CN", "T2", "T3", "T4", "T5", "T6", "T7"];
const DOW_FULL = ["Chủ nhật", "Thứ Hai", "Thứ Ba", "Thứ Tư", "Thứ Năm", "Thứ Sáu", "Thứ Bảy"];
const PRAISE = ["Tuyệt vời!", "Chuẩn luôn!", "Giỏi quá!", "Chính xác!", "Đỉnh!", "Quá đúng!", "Ngon lành!"];
const praise = () => PRAISE[Math.floor(Math.random() * PRAISE.length)];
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
const study = document.getElementById("study");
const doneDays = () => Object.values(S.days).filter((d) => d.done).length;

/* =========================================================
   Router
   ========================================================= */
const views = { home: viewHome, words: viewWords, roadmap: viewRoadmap, songs: viewSongs, settings: viewSettings };
function route() {
  if (study && !study.hidden) { try { speechSynthesis.cancel(); } catch {} study.hidden = true; study.innerHTML = ""; document.body.style.overflow = ""; }
  const name = (location.hash.replace(/^#\/?/, "").split("/")[0]) || "home";
  const fn = views[name] || viewHome;
  document.querySelectorAll("[data-nav]").forEach((a) => a.classList.toggle("active", a.dataset.nav === (views[name] ? name : "home")));
  const v = $("#view");
  v.innerHTML = fn();
  if (fn.after) fn.after(v);
  renderSideUser();
  if (!fn.keepScroll) window.scrollTo(0, 0);
}
window.addEventListener("hashchange", route);
function renderSideUser() {
  const st = C.stats(S, today());
  const stg = C.stageOf(doneDays() + 1);
  $("#sideUser").innerHTML = `<b>${esc(S.settings.name)}</b><span style="color:var(--ink-3)">${stg.icon} ${esc(stg.name)} · ${esc(stg.level)}</span>
    <div class="mini"><div><strong>🔥 ${st.streak}</strong>ngày liền</div><div><strong>${st.learned}</strong>từ đã học</div></div>`;
}

/* =========================================================
   Trang chủ
   ========================================================= */
function weekStrip() {
  const t = today();
  const [y, m, d] = t.split("-").map(Number);
  const mondayOffset = (new Date(y, m - 1, d).getDay() + 6) % 7;
  let html = "", doneCount = 0;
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
function miniPath() {
  const done = doneDays();
  const cur = Math.min(done + 1, C.TOTAL_DAYS);
  const stg = C.stageOf(cur);
  const inStage = cur - stg.from;
  const len = stg.to - stg.from + 1;
  const nodes = [];
  for (let k = Math.max(stg.from, cur - 3); k <= Math.min(stg.to, cur + 3); k++) {
    const cls = k < cur ? "done" : k === cur ? "cur" : "lock";
    nodes.push(`<span class="pn ${cls}">${k < cur ? "✓" : k === cur ? "▶" : k % 7 === 0 ? "🎁" : k === stg.to ? "🏆" : k}</span>`);
  }
  return `<section class="card road-mini tape" style="--tape:#e1d8f4">
    <h3>🗺️ Đường tới 650+ <a href="#/roadmap" style="font-size:13px;color:var(--ink-3)">Xem bản đồ →</a></h3>
    <div class="stage-head"><span class="stage-ico">${stg.icon}</span><div><small>Chặng ${stg.n}/7 · ${esc(stg.level)}</small><b>${esc(stg.name)}</b></div></div>
    <div class="pathline">${nodes.join('<i class="dash"></i>')}</div>
    <div class="timebar" style="margin-top:8px"><span>Ngày học thứ ${cur}</span><div class="bar"><i style="width:${(inStage / len) * 100}%"></i></div><span>${inStage}/${len}</span></div>
    ${!connected() ? `<div class="phase" style="background:#fff3cf;border-color:#ecd48a">⚙️ Chưa kết nối máy chủ nhắc học & AI. <a href="#/settings">Vào Cài đặt</a></div>` : ""}
  </section>`;
}
function songBadge() {
  const t = today();
  const s = S.songs.find((x) => x.active);
  const did = S.songs.some((x) => (x.days || []).includes(t));
  return `<section class="card tape" style="--tape:#f9d6e0">
    <h3 style="font-size:18px;display:flex;justify-content:space-between">🍨 Món tráng miệng <a href="#/songs" style="font-size:13px;color:var(--ink-3)">Mở →</a></h3>
    <p style="margin:6px 0 0;color:var(--ink-2);font-size:14px">${s ? `Bài tuần này: <b>${esc(s.title)}</b>` : "Chọn 1 bài hát để luyện nghe – hát theo (không bắt buộc)."}${did ? " · <span style='color:var(--ok);font-weight:700'>Hôm nay đã luyện ✓</span>" : ""}</p>
  </section>`;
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
  const started = doneN > (day.plan.review.length ? 0 : 1);

  const steps = C.STEPS.map((s0, i) => {
    const s = C.stepInfo(s0, day);
    const done = !!day.steps[s.id];
    const isNext = next && next.id === s.id;
    const locked = !done && !isNext;
    let sub = s.sub || "";
    if (s.id === "review") sub = day.plan.review.length ? `${day.plan.review.length} từ đến hạn · nhiều dạng trộn lẫn` : "Hôm nay chưa có từ cần ôn";
    if (s.id === "new") sub = day.plan.newIds.length ? `${day.plan.newIds.length} từ mới · hình, nghe, nói, gõ` : "Tạm dừng từ mới để ôn cho kịp";
    return `<button class="step ${done ? "done" : ""} ${isNext ? "next" : ""} ${locked ? "locked" : ""}" data-step="${s.id}">
      <span class="ico c-${s.color}">${s.icon}</span>
      <span class="t"><small>Phần ${i + 1} · ${esc(sub)}</small><b>${esc(s.name)}</b></span>
      ${done ? `<span class="meta">✓ Xong</span>` : isNext ? `<span class="pill">Tiếp theo</span>` : `<span class="meta">🔒 ~${s.mins} phút</span>`}
    </button>`;
  }).join("");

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
      ${next ? `<button class="btn" data-step="${next.id}">🍰 ${started ? "Học tiếp" : "Bắt đầu học"}</button>` : `<span class="btn green" style="pointer-events:none">✓ Xong hôm nay</span>`}
    </div>
  </section>

  <div class="grid2">
    <section class="card plan tape" style="--tape:#f3c9a7">
      <div class="plan-head"><span style="font-size:30px">📋</span><h2>Miếng bánh hôm nay</h2>${ring(doneN, C.STEPS.length)}</div>
      ${day.done ? `<div class="done-banner"><span class="big">🎉</span><div><b>Đã ăn hết miếng bánh hôm nay!</b><br><span style="color:var(--ink-2);font-size:14px">Nghỉ ngơi thôi anh. Miếng mới mở lúc 0h. Muốn thì ôn thêm hoặc ăn món tráng miệng 🍨.</span></div></div>` : ""}
      ${day.plan.paused ? `<div class="paused-note">⚠️ Đang có ${day.plan.backlog} từ đến hạn ôn — hôm nay tạm dừng từ mới để ôn cho kịp.</div>` : ""}
      ${steps}
      <div class="timebar"><span>Hôm nay ${minsAll - minsLeft}/${minsAll} phút</span><div class="bar"><i style="width:${(doneN / C.STEPS.length) * 100}%"></i></div><span>${Math.round((doneN / C.STEPS.length) * 100)}%</span></div>
      ${day.done ? `<div class="actions two" style="margin-top:14px"><button class="btn ghost" id="extraBtn">🔁 Ôn thêm</button><button class="btn ghost" id="extraMatch">⚡ Ghép cặp</button></div>` : ""}
    </section>

    <div class="side-col">
      ${miniPath()}
      <section class="card tape" style="--tape:#cfe3f3">
        <h3 style="font-size:18px;margin-bottom:10px">📈 Tiến độ</h3>
        <div class="stats">
          <div class="stat"><small>Từ đã học</small><b>${st.learned}</b></div>
          <div class="stat"><small>Đã thuộc</small><b>${st.mastered}</b></div>
          <div class="stat"><small>Ôn ngày mai</small><b>${st.dueTomorrow}</b></div>
          <div class="stat"><small>Ngày hoàn thành</small><b>${st.daysDone}</b></div>
        </div>
      </section>
      ${songBadge()}
    </div>
  </div>`;
}
viewHome.after = (v) => {
  v.querySelectorAll("[data-step]").forEach((b) => b.addEventListener("click", () => {
    if (b.classList.contains("locked")) { toast("Làm lần lượt từng phần nhé — phần này mở sau phần trước"); return; }
    const id = b.dataset.step;
    if (S.days[today()].steps[id]) { toast("Phần này đã xong ✓"); return; }
    startStep(id);
  }));
  const ex = $("#extraBtn", v); if (ex) ex.addEventListener("click", () => runReview(true));
  const em = $("#extraMatch", v); if (em) em.addEventListener("click", () => runMatchExtra());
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
    <div class="toolbar"><input class="input" id="wq" placeholder="Tìm từ hoặc nghĩa..." value="${esc(wordFilter.q)}" style="flex:1;min-width:200px" /></div>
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
      return `<div class="witem"><span class="wemo">${w.e || "📘"}</span>
        <div style="min-width:0;flex:1"><div class="w">${esc(w.w)} <span class="ipa">${esc(w.ipa)}</span></div><div class="vi">${esc(w.vi)}</div></div>
        <button class="icon-btn" data-say="${w.id}" aria-label="Nghe">🔊</button>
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
   Bản đồ lộ trình (kiểu Duolingo)
   ========================================================= */
const WAVE = [0, 56, 92, 56, 0, -56, -92, -56];
function viewRoadmap() {
  const done = doneDays();
  const cur = done + 1;
  const curStage = C.stageOf(Math.min(cur, C.TOTAL_DAYS));
  const pct = Math.round((done / C.TOTAL_DAYS) * 100);
  const stages = C.STAGES.map((stg) => {
    const passed = done >= stg.to;
    const active = stg === curStage;
    const nodes = [];
    for (let k = stg.from; k <= stg.to; k++) {
      const x = WAVE[(k - stg.from) % WAVE.length];
      const cls = k <= done ? "done" : k === cur ? "cur" : "lock";
      const isGate = k === stg.to;
      const chest = k % 7 === 0 && !isGate;
      let ico = k <= done ? "✓" : k === cur ? "▶" : "🔒";
      if (chest) ico = "🎁";
      if (isGate) ico = "🏆";
      const label = k === cur ? `<span class="nlabel">Hôm nay · ngày ${k}</span>` : chest ? `<span class="nlabel muted">Rương tuần ${k / 7}</span>` : isGate ? `<span class="nlabel muted">Kiểm tra lên cấp</span>` : "";
      nodes.push(`<div class="nrow" ${k === cur ? 'id="curNode"' : ""}><div class="nwrap" style="transform:translateX(${x}px)"><div class="node ${cls} ${chest ? "chest" : ""} ${isGate ? "gate" : ""}" title="Ngày ${k}">${ico}</div>${label}</div></div>`);
    }
    return `<div class="stage ${passed ? "passed" : active ? "active" : "future"}">
      <div class="stage-banner"><span class="sb-ico">${stg.icon}</span><div><small>Chặng ${stg.n} · Ngày ${stg.from}–${stg.to} · ${esc(stg.level)}</small><b>${esc(stg.name)}</b><span>${esc(stg.desc)}</span></div>${passed ? "<em>✓</em>" : active ? `<em>${Math.max(0, done - stg.from + 1)}/${stg.to - stg.from + 1}</em>` : "<em>🔒</em>"}</div>
      <div class="nodes">${nodes.join("")}</div>
    </div>`;
  }).join("");
  return `
  <div class="section-title"><h2>Bản đồ tới 650+</h2><span class="hand">mỗi ô là một ngày học trọn vẹn</span></div>
  <div class="card road-top">
    <div><small>Đang ở</small><b>${curStage.icon} ${esc(curStage.name)}</b><span>Cấp ước lượng: ${esc(curStage.level)}</span></div>
    <div><small>Đã hoàn thành</small><b>${done}/${C.TOTAL_DAYS} ngày</b><div class="bar" style="margin-top:6px"><i style="width:${pct}%"></i></div></div>
  </div>
  <p class="help" style="margin:10px 4px;color:var(--ink-3);font-size:13px">Cấp độ là ước lượng để tạo động lực (theo số ngày học & từ đã thuộc), không phải điểm thi thật. Mỗi lần qua cổng 🏆 nên làm thử 1 đề TOEIC để biết điểm thật.</p>
  <div class="path">${stages}</div>
  <div class="card" style="margin-top:14px;font-size:14px;color:var(--ink-2)">
    <b style="color:var(--ink)">Mỗi ngày ~45 phút:</b> sáng/đi đường ôn trộn · nghỉ trưa từ mới · tối sau khi các con ngủ phần ngữ cảnh, nói và thử thách.
  </div>`;
}
viewRoadmap.keepScroll = true;
viewRoadmap.after = (v) => {
  const n = $("#curNode", v);
  window.scrollTo(0, 0);
  if (n) setTimeout(() => n.scrollIntoView({ block: "center", behavior: "smooth" }), 150);
};

/* =========================================================
   Góc bài hát (món tráng miệng)
   ========================================================= */
const SUGGEST = [
  ["Perfect", "Ed Sheeran", "Chậm, phát âm rõ, nhiều từ đời thường"],
  ["Count on Me", "Bruno Mars", "Vui, dễ hát, câu ngắn"],
  ["Someone Like You", "Adele", "Chậm, cảm xúc, nối âm hay"],
  ["Let It Be", "The Beatles", "Rất chậm, lặp lại nhiều"],
  ["Lemon Tree", "Fool's Garden", "Nhịp đều, dễ bắt chước"],
  ["I'm Yours", "Jason Mraz", "Nhanh hơn — để dành tháng 2"],
];
const SONG_WEEK = ["T2: Nghe trọn bài, xem bản dịch — chưa hát", "T3: Học 2–3 câu đầu, lặp A–B ở tốc độ 0.75, nói nhỏ theo", "T4: Thêm 2–3 câu, đánh dấu chỗ nối âm", "T5: Hát đè cùng ca sĩ ở tốc độ 1.0 các câu đã học", "T6: Thêm vài câu nữa, ghi âm 1 lần", "T7/CN: Hát cả bài, ghi âm và so với bản gốc 🎉"];
let YT = null, ytReady = null, songTimer = null, A = null, B = null, loopOn = false, rec = null, recChunks = [];
function ytId(url) {
  const m = String(url).match(/(?:youtu\.be\/|v=|embed\/|shorts\/)([\w-]{11})/);
  return m ? m[1] : (/^[\w-]{11}$/.test(url) ? url : null);
}
function loadYT() {
  if (ytReady) return ytReady;
  ytReady = new Promise((res) => {
    window.onYouTubeIframeAPIReady = () => res();
    const s = document.createElement("script");
    s.src = "https://www.youtube.com/iframe_api";
    s.onerror = () => res("fail");
    document.head.appendChild(s);
    setTimeout(() => res(window.YT && window.YT.Player ? undefined : "fail"), 8000);
  });
  return ytReady;
}
function viewSongs() {
  const active = S.songs.find((x) => x.active);
  const t = today();
  return `
  <div class="section-title"><h2>Góc bài hát 🍨</h2><span class="hand">món tráng miệng — không bắt buộc</span></div>
  <div class="grid2" style="margin-top:0">
    <section class="card">
      ${active ? `
        <div class="row" style="justify-content:space-between;margin-top:0"><b style="font-size:18px">🎵 ${esc(active.title)}</b><span class="lv lv5">Đã luyện ${(active.days || []).length} buổi</span></div>
        <div id="ytWrap" class="ytwrap"><div id="yt"></div></div>
        <div class="songctl">
          <button class="btn small ghost" id="back5">⏪ 5s</button>
          <button class="btn small" id="pp">▶ / ⏸</button>
          <select class="input" id="spd" style="width:auto"><option value="0.75">Tốc độ 0.75</option><option value="1" selected>Tốc độ 1.0</option><option value="0.5">Tốc độ 0.5</option></select>
          <button class="btn small ghost" id="setA">Đặt A</button>
          <button class="btn small ghost" id="setB">Đặt B</button>
          <button class="btn small ghost" id="loop">🔁 Lặp A–B: tắt</button>
        </div>
        <div class="status" id="abInfo" style="margin-top:8px">Mẹo: phát tới đầu câu → bấm “Đặt A”, tới cuối câu → “Đặt B”, rồi bật lặp và hát theo.</div>
        <div class="songctl" style="margin-top:12px">
          <button class="btn small" id="recBtn">⏺ Ghi âm giọng anh</button>
          <audio id="recAudio" controls hidden></audio>
        </div>
        <div class="actions two" style="margin-top:14px">
          <button class="btn ${(active.days || []).includes(t) ? "green" : ""}" id="didToday">${(active.days || []).includes(t) ? "✓ Hôm nay đã luyện" : "✔ Đánh dấu đã luyện hôm nay"}</button>
          <a class="btn ghost" target="_blank" rel="noopener" href="https://www.musixmatch.com/search/${encodeURIComponent(active.title)}">📄 Xem lời (Musixmatch)</a>
        </div>`
      : `<p style="margin-top:0">Chưa chọn bài nào. Dán link YouTube của bài hát anh thích ở bên cạnh, hoặc chọn từ gợi ý.</p>`}
      <h3 style="font-size:16px;margin:18px 0 6px">📅 Học 1 bài trong 1 tuần</h3>
      <ul class="weekplan">${SONG_WEEK.map((x) => `<li>${esc(x)}</li>`).join("")}</ul>
    </section>
    <div class="side-col">
      <section class="card">
        <h3 style="font-size:17px">➕ Thêm bài hát</h3>
        <div class="row"><input class="input" id="sTitle" placeholder="Tên bài, ví dụ: Perfect – Ed Sheeran" /></div>
        <div class="row"><input class="input" id="sUrl" placeholder="Link YouTube (có phụ đề/lyrics càng tốt)" autocapitalize="off" /></div>
        <div class="row"><button class="btn" id="sAdd">Thêm & chọn làm bài tuần này</button></div>
        ${S.songs.length ? `<h3 style="font-size:15px;margin-top:14px">Bài đã thêm</h3>${S.songs.map((s, i) => `<div class="witem" style="margin-top:6px"><span class="wemo">${s.active ? "🎧" : "🎵"}</span><div style="flex:1;min-width:0"><div class="w">${esc(s.title)}</div><div class="vi">${(s.days || []).length} buổi đã luyện</div></div>${s.active ? "" : `<button class="btn small ghost" data-act="${i}">Chọn</button>`}<button class="icon-btn" data-delsong="${i}" aria-label="Xóa">✕</button></div>`).join("")}` : ""}
      </section>
      <section class="card">
        <h3 style="font-size:17px">💡 Gợi ý để bắt đầu</h3>
        ${SUGGEST.map(([t1, a, why]) => `<div class="witem" style="margin-top:6px"><span class="wemo">🎶</span><div style="flex:1"><div class="w">${esc(t1)} <span class="ipa">${esc(a)}</span></div><div class="vi">${esc(why)}</div></div><a class="btn small ghost" target="_blank" rel="noopener" href="https://www.youtube.com/results?search_query=${encodeURIComponent(t1 + " " + a + " lyrics")}">Tìm</a></div>`).join("")}
        <p class="help" style="font-size:12px;color:var(--ink-3);margin-top:10px">Tìm trên YouTube → bấm Chia sẻ → Sao chép liên kết → dán vào ô “Link YouTube”.</p>
      </section>
    </div>
  </div>`;
}
viewSongs.after = (v) => {
  clearInterval(songTimer); A = B = null; loopOn = false; YT = null;
  $("#sAdd", v).onclick = () => {
    const title = $("#sTitle", v).value.trim(), url = $("#sUrl", v).value.trim();
    if (!title || !ytId(url)) { toast("Cần tên bài và link YouTube hợp lệ"); return; }
    S.songs.forEach((s) => (s.active = false));
    S.songs.unshift({ title, url, days: [], active: true, added: today() });
    save(); route();
  };
  v.querySelectorAll("[data-act]").forEach((b) => b.onclick = () => { S.songs.forEach((s, i) => (s.active = i === Number(b.dataset.act))); save(); route(); });
  v.querySelectorAll("[data-delsong]").forEach((b) => b.onclick = () => { if (confirm("Xóa bài này?")) { S.songs.splice(Number(b.dataset.delsong), 1); save(); route(); } });
  const active = S.songs.find((x) => x.active);
  if (!active) return;
  $("#didToday", v).onclick = () => { const t = today(); active.days = active.days || []; if (!active.days.includes(t)) active.days.push(t); save(); toast("🍨 Ngon! Đã ghi nhận buổi luyện hát"); route(); };
  loadYT().then((st) => {
    if (!$("#yt")) return;
    if (st === "fail" || !window.YT || !window.YT.Player) { $("#ytWrap").innerHTML = `<div class="empty">Không tải được YouTube. <a target="_blank" rel="noopener" href="${esc(active.url)}">Mở bài trên YouTube</a></div>`; return; }
    YT = new window.YT.Player("yt", { videoId: ytId(active.url), playerVars: { playsinline: 1, rel: 0, cc_load_policy: 1 }, width: "100%", height: "100%" });
  });
  const P = () => (YT && YT.getCurrentTime ? YT : null);
  $("#pp", v).onclick = () => { const p = P(); if (!p) return; p.getPlayerState() === 1 ? p.pauseVideo() : p.playVideo(); };
  $("#back5", v).onclick = () => { const p = P(); if (p) p.seekTo(Math.max(0, p.getCurrentTime() - 5), true); };
  $("#spd", v).onchange = (e) => { const p = P(); if (p) p.setPlaybackRate(Number(e.target.value)); };
  const info = () => { $("#abInfo").textContent = `A = ${A == null ? "–" : A.toFixed(1) + "s"} · B = ${B == null ? "–" : B.toFixed(1) + "s"} · Lặp: ${loopOn ? "bật" : "tắt"}`; $("#loop").textContent = `🔁 Lặp A–B: ${loopOn ? "bật" : "tắt"}`; };
  $("#setA", v).onclick = () => { const p = P(); if (p) { A = p.getCurrentTime(); if (B != null && B <= A) B = null; info(); } };
  $("#setB", v).onclick = () => { const p = P(); if (p) { B = p.getCurrentTime(); if (A != null && B > A) loopOn = true; info(); } };
  $("#loop", v).onclick = () => { loopOn = !loopOn && A != null && B != null; info(); };
  songTimer = setInterval(() => { const p = P(); if (!p || !loopOn || A == null || B == null) return; if (p.getCurrentTime() >= B) p.seekTo(A, true); }, 200);
  $("#recBtn", v).onclick = async () => {
    const btn = $("#recBtn");
    if (rec && rec.state === "recording") { rec.stop(); return; }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      recChunks = [];
      rec = new MediaRecorder(stream);
      rec.ondataavailable = (e) => recChunks.push(e.data);
      rec.onstop = () => {
        stream.getTracks().forEach((tr) => tr.stop());
        const a = $("#recAudio"); if (!a) return;
        a.src = URL.createObjectURL(new Blob(recChunks, { type: rec.mimeType || "audio/mp4" })); a.hidden = false;
        btn.textContent = "⏺ Ghi âm lại"; btn.classList.remove("green");
      };
      rec.start(); btn.textContent = "⏹ Dừng ghi âm"; btn.classList.add("green");
    } catch { toast("Không mở được micro. Hãy cho phép micro trong Cài đặt."); }
  };
};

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
      <hr class="sep">
      <div class="row"><label>Nhắc liên tục nếu chưa xong</label><label class="switch" style="min-width:0"><input type="checkbox" id="nagOn" ${s.nag.enabled ? "checked" : ""}><span></span></label></div>
      <div class="row"><label for="nagStart">Bắt đầu nhắc từ</label><input class="input" type="time" id="nagStart" value="${s.nag.start}" /></div>
      <div class="row"><label for="nagEvery">Nhắc lại mỗi</label><select class="input" id="nagEvery">${[15, 30, 60].map((n) => `<option value="${n}" ${n == s.nag.every ? "selected" : ""}>${n} phút</option>`).join("")}</select></div>
      <div class="row"><label for="nagEnd">Dừng nhắc lúc</label><input class="input" type="time" id="nagEnd" value="${s.nag.end}" /></div>
      <hr class="sep">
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
      <p class="help">Dùng để đồng bộ tiến độ, gửi nhắc học, tạo hội thoại & chấm bằng AI. Thông tin này chỉ lưu trên máy này.</p>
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
      <p class="help">Kho từ hiện có: ${WORDS.length} từ · ${WORDS.length ? Math.max(...WORDS.map((w) => w.day)) : 0} ngày học.</p>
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
  times.addEventListener("click", (e) => { const b = e.target.closest("[data-del]"); if (b) b.parentElement.remove(); });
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
      st.textContent = "✅ Kết nối thành công" + (r.data.gemini ? " · AI sẵn sàng" : " · ⚠️ chưa cài GEMINI_API_KEY");
      const changed = await pullState();
      if (changed) toast("Đã tải tiến độ từ máy chủ"); else pushState(true);
      setTimeout(route, 900);
    } catch (e) { st.className = "status bad"; st.textContent = "❌ " + e.message; }
  });
  $("#pushOn", v).addEventListener("click", enablePush);
  $("#pushTest", v).addEventListener("click", async () => {
    try { const r = await api("/api/test-push", { method: "POST" }); toast(r.data.ok ? "Đã gửi — xem thông báo nhé" : (r.data.error || "Gửi không thành công")); }
    catch (e) { toast("Lỗi: " + e.message); }
  });
  $("#exp", v).addEventListener("click", () => {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([JSON.stringify(S)], { type: "application/json" }));
    a.download = `toeic-thuongloc-${today()}.json`; a.click();
  });
  $("#imp", v).addEventListener("change", async (e) => {
    const f = e.target.files[0]; if (!f) return;
    try { const data = JSON.parse(await f.text()); if (!data.version || !data.cards) throw new Error("File không đúng định dạng"); S = data; normalize(); save(); toast("Đã nhập dữ liệu"); route(); }
    catch (err) { toast("Lỗi: " + err.message); }
  });
  $("#reset", v).addEventListener("click", () => {
    if (!confirm("Xóa toàn bộ tiến độ học? Không thể hoàn tác.")) return;
    if (!confirm("Chắc chắn chứ anh? Toàn bộ từ đã học sẽ mất.")) return;
    const keep = S.settings;
    S = C.newState(today()); S.settings = keep; normalize(); save(); pushState(true); toast("Đã xóa"); location.hash = "#/";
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
  } catch (e) { st.className = "status bad"; st.textContent = "❌ " + e.message; }
}

/* =========================================================
   Khung màn hình học
   ========================================================= */
function openStudy(title) {
  study.hidden = false;
  document.body.style.overflow = "hidden";
  study.innerHTML = `<div class="study-top"><button class="x" id="sx" aria-label="Đóng">✕</button><span class="ttl">${esc(title)}</span><div class="bar"><i id="sbar" style="width:0%"></i></div><span class="cnt" id="scnt"></span></div><div class="study-body" id="sb"></div>`;
  $("#sx").addEventListener("click", closeStudy);
  study.scrollTop = 0;
  return $("#sb");
}
function setProgress(done, total) {
  const b = $("#sbar"); if (!b) return;
  b.style.width = (total ? Math.min(1, done / total) * 100 : 0) + "%";
  $("#scnt").textContent = `${Math.min(Math.floor(done), total)}/${total}`;
}
function closeStudy() {
  try { speechSynthesis.cancel(); } catch {}
  study.hidden = true; study.innerHTML = "";
  document.body.style.overflow = "";
  route();
}
function completeStep(id) {
  const day = S.days[today()];
  day.steps[id] = true;
  if (C.stepsDone(day) === C.STEPS.length) { day.done = true; day.doneAt = Date.now(); }
  save();
  return day;
}
function stepDoneScreen(body) {
  const day = S.days[today()];
  const n = C.stepsDone(day);
  const next = C.nextStep(day);
  setProgress(1, 1);
  if (day.done) {
    const dd = doneDays();
    const stg = C.stageOf(dd);
    const nxt = C.stageOf(dd + 1);
    const stageUp = nxt !== stg;
    body.innerHTML = `<div class="card celebrate"><div class="big">${stageUp ? "🏆" : dd % 7 === 0 ? "🎁" : "🎂"}</div><h2>Hoàn thành 100%!</h2>
      <p>Ngày học thứ <b>${dd}</b> · chuỗi <b>🔥 ${C.streak(S, today())} ngày</b>.<br>
      ${stageUp ? `Qua chặng <b>${stg.icon} ${esc(stg.name)}</b>! Chặng mới: <b>${nxt.icon} ${esc(nxt.name)}</b>.` : dd % 7 === 0 ? "Mở được rương tuần! Một tuần trọn vẹn 💪" : `Còn ${stg.to - dd} ngày nữa là qua chặng ${stg.icon} ${esc(stg.name)}.`}<br>Nghỉ ngơi với gia đình thôi — mai mình ăn miếng mới nhé!</p>
      <div class="actions"><button class="btn" id="fin2">🗺️ Xem bản đồ</button><button class="btn ghost" id="fin">Về trang chủ</button></div></div>`;
    $("#fin2").addEventListener("click", () => { location.hash = "#/roadmap"; closeStudy(); });
    try { navigator.vibrate && navigator.vibrate([60, 40, 60]); } catch {}
  } else {
    const ni = next ? C.stepInfo(next, day) : null;
    body.innerHTML = `<div class="card celebrate"><div class="big">✅</div><h2>Xong phần ${n}/${C.STEPS.length}</h2>
      <p>${ni ? `Phần tiếp theo: <b>${ni.icon} ${esc(ni.name)}</b> (~${ni.mins} phút)` : ""}</p>
      <div class="actions">${ni ? `<button class="btn" id="goNext">Học tiếp ngay</button>` : ""}<button class="btn ghost" id="fin">Để lát nữa</button></div></div>`;
  }
  $("#fin").addEventListener("click", closeStudy);
  const gn = $("#goNext");
  if (gn) gn.addEventListener("click", () => startStep(next.id));
}
function startStep(id) {
  const day = S.days[today()];
  const mix = day.plan.mix || {};
  if (id === "review") return runReview();
  if (id === "new") return runNew();
  if (id === "write") return ({ dialogue: () => runStory("dialogue"), email: () => runStory("email"), write: runWrite, scramble: runScramble, dictation: runDictation })[mix.write || "write"]();
  if (id === "speak") return ({ free: runFreeSpeak, read: runSpeak, roleplay: runRoleplay })[mix.speak || "read"]();
  if (id === "quiz") return ({ quiz: runQuiz, match: runMatch })[mix.quiz || "quiz"]();
}

/* =========================================================
   Các "viên gạch" bài tập dùng lại
   ========================================================= */
function wordHead(w, big = true) {
  return `<div class="emo ${big ? "" : "sm"}">${w.e || "📘"}</div><div class="word">${esc(w.w)}</div><div class="ipa">${esc(w.ipa)}</div>`;
}
function typeCard(body, w, prompt, cb, { listenMode = false } = {}) {
  let tries = 0;
  if (window.__TEST) window.__answer = w.w;
  const blank = C.blankSentence(w);
  body.innerHTML = `<div class="sub">${esc(prompt)}</div>
    <div class="card flash">${listenMode
      ? `<button class="mic" id="play" style="font-size:30px" aria-label="Nghe">🔊</button><div class="hint">Nghe và gõ lại từ (bấm loa để nghe lại)</div>`
      : `<div class="emo sm">${w.e || ""}</div><div class="mean" style="margin:0">${esc(w.vi)}</div><span class="pos">${esc(w.pos)}</span>${blank ? `<div class="ex">${esc(blank)}</div>` : ""}<div class="exvi">${esc(w.exvi)}</div>`}
    <div class="hint">Gợi ý: ${w.w.length} ký tự, bắt đầu bằng “${esc(w.w[0])}”</div></div>
    <input class="input typein" id="ti" autocomplete="off" autocapitalize="off" autocorrect="off" spellcheck="false" placeholder="gõ từ tiếng Anh..." />
    <div id="fb"></div>
    <div class="actions"><button class="btn" id="chk">Kiểm tra</button></div>`;
  if (listenMode) { $("#play").onclick = () => speak(w.w, 0.8); speak(w.w, 0.8); }
  const inp = $("#ti");
  setTimeout(() => inp.focus(), 50);
  const check = () => {
    const val = inp.value;
    if (!val.trim()) return;
    if (C.typedOk(val, w.w)) {
      speak(w.w);
      $("#fb").innerHTML = `<div class="feedback ok"><b>✓ ${praise()}</b>${esc(w.w)} ${esc(w.ipa)} — ${esc(w.vi)}</div>`;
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
function lettersCard(body, w, prompt, cb) {
  const letters = C.scrambleLetters(w.w);
  if (window.__TEST) window.__answer = w.w;
  let picked = [], tries = 0;
  const draw = () => {
    body.innerHTML = `<div class="sub">${esc(prompt)}</div>
      <div class="card flash" style="min-height:0"><div class="emo sm">${w.e || ""}</div><div class="mean" style="margin:0">${esc(w.vi)}</div><div class="ipa">${esc(w.ipa)}</div>
      <div class="answer-line">${picked.map((i) => `<span class="tile-l on" data-un="${i}">${letters[i] === " " ? "␣" : esc(letters[i])}</span>`).join("") || "<span class='hint'>Chạm các chữ bên dưới theo đúng thứ tự</span>"}</div></div>
      <div class="letters">${letters.map((ch, i) => picked.includes(i) ? `<span class="tile-l ghost"></span>` : `<button class="tile-l" data-i="${i}">${ch === " " ? "␣" : esc(ch)}</button>`).join("")}</div>
      <div id="fb"></div>`;
    body.querySelectorAll("[data-i]").forEach((b) => b.onclick = () => { picked.push(Number(b.dataset.i)); if (picked.length === letters.length) finish(); else draw(); });
    body.querySelectorAll("[data-un]").forEach((b) => b.onclick = () => { picked = picked.filter((x) => x !== Number(b.dataset.un)); draw(); });
  };
  const finish = () => {
    const got = picked.map((i) => letters[i]).join("");
    if (C.typedOk(got, w.w)) {
      draw(); speak(w.w);
      $("#fb").innerHTML = `<div class="feedback ok"><b>✓ ${praise()}</b>${esc(w.w)}</div><div class="actions"><button class="btn green" id="nx">Tiếp →</button></div>`;
      $("#nx").onclick = () => cb(tries === 0);
    } else {
      tries++; picked = []; draw();
      $("#fb").innerHTML = `<div class="feedback bad"><b>Chưa đúng — thử lại.</b>Đáp án bắt đầu bằng “${esc(w.w.slice(0, 2))}…”</div>`;
    }
  };
  draw();
}
function mcqCard(body, header, promptHtml, options, correctId, cb, { sayOnAnswer } = {}) {
  body.innerHTML = `${header}<div class="card flash" style="min-height:170px">${promptHtml}</div>
    <div class="opts">${options.map((o) => `<button class="opt" data-id="${o.id}"${window.__TEST && String(o.id) === String(correctId) ? ' data-test="1"' : ""}>${o.html || esc(o.text)}</button>`).join("")}</div><div id="fb"></div>`;
  body.querySelectorAll(".opt").forEach((b) => b.onclick = () => {
    const ok = String(b.dataset.id) === String(correctId);
    body.querySelectorAll(".opt").forEach((x) => { x.disabled = true; if (String(x.dataset.id) === String(correctId)) x.classList.add("right"); });
    if (!ok) b.classList.add("wrong");
    if (sayOnAnswer) speak(sayOnAnswer);
    cb(ok, $("#fb"));
  });
}
function micBlock(fallbackText) {
  return `<div style="margin-top:14px">${canListen ? `<button class="mic" id="mic" aria-label="Bấm để nói">🎤</button>` : ""}</div>
    <div class="heard" id="heard">${canListen ? "Bấm micro rồi đọc to" : fallbackText}</div>`;
}
function speakWordCard(body, w, header, next) {
  let fails = 0;
  body.innerHTML = `${header}<div class="sub">Đọc to từ này</div>
    <div class="card flash">${wordHead(w, false)}<div class="mean" style="font-size:16px">${esc(w.vi)}</div>
    <div class="speakrow"><button class="btn small ghost" id="sw">🔊 Nghe mẫu</button><a class="btn small ghost" target="_blank" rel="noopener" href="${yg(w)}">🎬 Người thật nói</a></div>
    ${micBlock("Máy này không nhận giọng được — anh đọc to 3 lần rồi bấm nút dưới")}</div>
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
      if (C.spokenWordOk(alts, w.w)) { $("#fb").innerHTML = `<div class="feedback ok"><b>🎉 Phát âm tốt!</b></div>`; setTimeout(next, 700); }
      else { fails++; $("#fb").innerHTML = `<div class="feedback bad"><b>Thử lại nhé.</b>Nghe mẫu rồi đọc chậm, rõ từng âm.</div>`; if (fails >= 3) $("#skip").hidden = false; }
    }, (err) => {
      mic.classList.remove("listening");
      if (err === "not-allowed" || err === "service-not-allowed") { $("#heard").textContent = "Chưa cho phép micro. Vào Cài đặt iPhone → Safari → Micro."; $("#skip").hidden = false; }
      else if (err === "unsupported") $("#skip").hidden = false;
      else if (err) { $("#heard").textContent = "Không nghe rõ, bấm micro và thử lại."; fails++; if (fails >= 3) $("#skip").hidden = false; }
    });
  };
}
function speakSentenceCard(body, text, vi, header, next, { prompt = "Nghe rồi đọc to cả câu", autoplay = true } = {}) {
  let fails = 0;
  const words = text.split(/\s+/);
  body.innerHTML = `${header}<div class="sub">${esc(prompt)}</div>
    <div class="card flash"><div class="ex words-colored" id="sent" style="font-size:21px;font-weight:600;line-height:1.5">${words.map((x) => `<span>${esc(x)}</span>`).join(" ")}</div>
    ${vi ? `<div class="exvi">${esc(vi)}</div>` : ""}
    <div class="speakrow"><button class="btn small ghost" id="s1">🔊 Nghe</button><button class="btn small ghost" id="s2">🐢 Chậm</button></div>
    ${micBlock("Đọc to câu 3 lần rồi bấm nút dưới")}</div>
    <div id="fb"></div>
    <div class="actions">${canListen ? `<button class="btn ghost" id="skip" hidden>Bỏ qua (tôi đã đọc to)</button>` : `<button class="btn" id="self">✓ Tôi đã đọc to 3 lần</button>`}</div>`;
  $("#s1").onclick = () => speak(text);
  $("#s2").onclick = () => speak(text, 0.7);
  if (autoplay) speak(text);
  if (!canListen) { $("#self").onclick = next; return; }
  $("#skip").onclick = next;
  const mic = $("#mic");
  mic.onclick = () => {
    mic.classList.add("listening");
    $("#heard").textContent = "Đang nghe...";
    listen((alts) => {
      mic.classList.remove("listening");
      const m = C.sentenceMatch(alts, text);
      let k = 0;
      $("#sent").querySelectorAll("span").forEach((sp) => {
        const has = C.norm(sp.textContent).replace(/-/g, " ").split(" ").filter(Boolean);
        sp.className = has.every(() => m.marks[k++]) ? "hit" : "miss";
      });
      $("#heard").textContent = "Nghe được: “" + alts[0] + "”";
      const pct = Math.round(m.ratio * 100);
      if (m.ratio >= 0.75) {
        $("#fb").innerHTML = `<div class="feedback ok"><b>🎉 ${praise()} Khớp ${pct}%</b></div><div class="actions"><button class="btn green" id="nx">Tiếp →</button></div>`;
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
}
function matchGame(body, ids, header, onDone) {
  const rounds = [];
  for (let i = 0; i < ids.length; i += 5) rounds.push(ids.slice(i, i + 5));
  if (rounds.length > 1 && rounds[rounds.length - 1].length < 3) { const last = rounds.pop(); rounds[rounds.length - 1].push(...last); }
  let r = 0, mistakes = 0;
  const wrongIds = new Set();
  const t0 = Date.now();
  let timer = null;
  const play = () => {
    if (r >= rounds.length) { clearInterval(timer); return onDone({ secs: Math.round((Date.now() - t0) / 1000), mistakes, wrongIds: [...wrongIds] }); }
    const set = rounds[r];
    const left = C.shuffle(set), right = C.shuffle(set);
    let sel = null;
    const matched = new Set();
    body.innerHTML = `${header}<div class="sub">Vòng ${r + 1}/${rounds.length} · chạm 1 từ rồi chạm nghĩa của nó</div>
      <div class="timer-chip" id="clock">⏱ 0s</div>
      <div class="match"><div class="col">${left.map((id) => `<button class="mt" data-l="${id}">${esc(BY_ID[id].w)}</button>`).join("")}</div>
      <div class="col">${right.map((id) => `<button class="mt vi" data-r="${id}">${BY_ID[id].e || ""} ${esc(BY_ID[id].vi)}</button>`).join("")}</div></div>`;
    const tick = () => { const c = $("#clock"); if (c) c.textContent = `⏱ ${Math.round((Date.now() - t0) / 1000)}s · sai ${mistakes}`; };
    clearInterval(timer); timer = setInterval(tick, 500); tick();
    body.querySelectorAll("[data-l]").forEach((b) => b.onclick = () => {
      if (matched.has(Number(b.dataset.l))) return;
      body.querySelectorAll("[data-l]").forEach((x) => x.classList.remove("sel"));
      b.classList.add("sel"); sel = Number(b.dataset.l); speak(BY_ID[sel].w, 1);
    });
    body.querySelectorAll("[data-r]").forEach((b) => b.onclick = () => {
      if (sel == null || matched.has(Number(b.dataset.r))) return;
      const id = Number(b.dataset.r);
      const lb = body.querySelector(`[data-l="${sel}"]`);
      if (id === sel) {
        matched.add(id); lb.classList.remove("sel"); lb.classList.add("ok"); b.classList.add("ok"); sel = null;
        if (matched.size === set.length) { r++; setTimeout(play, 350); }
      } else {
        mistakes++; wrongIds.add(sel);
        b.classList.add("bad"); lb.classList.add("bad");
        setTimeout(() => { b.classList.remove("bad"); lb.classList.remove("bad"); }, 450);
      }
    });
  };
  play();
}
function scrambleCard(body, text, vi, header, cb) {
  const { chunks, shuffled } = C.scrambleChunks(text);
  if (window.__TEST) window.__answer = chunks;
  let picked = [], tries = 0;
  const draw = () => {
    body.innerHTML = `${header}<div class="sub">Chạm các mảnh để ghép thành câu đúng</div>
      <div class="card flash" style="min-height:0"><div class="exvi" style="font-size:16px">${esc(vi)}</div>
      <div class="answer-line big">${picked.map((i) => `<span class="chunk on" data-un="${i}">${esc(shuffled[i])}</span>`).join(" ") || "<span class='hint'>…</span>"}</div></div>
      <div class="letters">${shuffled.map((c, i) => picked.includes(i) ? "" : `<button class="chunk" data-i="${i}">${esc(c)}</button>`).join("")}</div>
      <div id="fb"></div>`;
    body.querySelectorAll("[data-i]").forEach((b) => b.onclick = () => { picked.push(Number(b.dataset.i)); if (picked.length === shuffled.length) check(); else draw(); });
    body.querySelectorAll("[data-un]").forEach((b) => b.onclick = () => { picked = picked.filter((x) => x !== Number(b.dataset.un)); draw(); });
  };
  const check = () => {
    const got = picked.map((i) => shuffled[i]).join(" ");
    draw();
    if (C.norm(got) === C.norm(chunks.join(" "))) {
      speak(text);
      $("#fb").innerHTML = `<div class="feedback ok"><b>✓ ${praise()}</b>${esc(text)}</div><div class="actions"><button class="btn green" id="nx">Tiếp →</button></div>`;
      $("#nx").onclick = () => cb(tries === 0);
    } else {
      tries++;
      $("#fb").innerHTML = `<div class="feedback bad"><b>Chưa đúng thứ tự.</b>Chạm vào mảnh đã chọn để gỡ ra và thử lại.${tries >= 2 ? `<br>Gợi ý: câu bắt đầu bằng “${esc(chunks[0])} ${esc(chunks[1] || "")}…”` : ""}</div>`;
    }
  };
  draw();
}
function dictationCard(body, text, vi, header, cb) {
  let tries = 0;
  body.innerHTML = `${header}<div class="sub">Nghe và gõ lại cả câu</div>
    <div class="card flash" style="min-height:0"><button class="mic" id="play" style="font-size:30px">🔊</button>
    <div class="speakrow"><button class="btn small ghost" id="slow">🐢 Nghe chậm</button></div><div class="exvi" id="vi" hidden>${esc(vi)}</div></div>
    <textarea class="input" id="ta" rows="2" placeholder="Gõ những gì anh nghe được..." style="margin-top:12px;font-size:17px" autocapitalize="sentences" autocorrect="off" spellcheck="false"></textarea>
    <div id="fb"></div><div class="actions two"><button class="btn ghost" id="hint">💡 Xem nghĩa</button><button class="btn" id="chk">Kiểm tra</button></div>`;
  $("#play").onclick = () => speak(text, 0.85);
  $("#slow").onclick = () => speak(text, 0.65);
  $("#hint").onclick = () => { $("#vi").hidden = false; };
  speak(text, 0.85);
  $("#chk").onclick = () => {
    const m = C.sentenceMatch([$("#ta").value], text);
    let k = 0;
    const colored = text.split(/\s+/).map((x) => { const has = C.norm(x).replace(/-/g, " ").split(" ").filter(Boolean); const ok = has.every(() => m.marks[k++]); return `<span class="${ok ? "hit" : "miss"}">${esc(x)}</span>`; }).join(" ");
    const pct = Math.round(m.ratio * 100);
    if (m.ratio >= 0.8) {
      $("#fb").innerHTML = `<div class="feedback ok"><b>✓ ${praise()} Đúng ${pct}%</b><div class="words-colored">${colored}</div></div><div class="actions"><button class="btn green" id="nx">Tiếp →</button></div>`;
      $("#nx").onclick = () => cb(tries === 0);
      $("#chk").disabled = true;
    } else {
      tries++;
      $("#fb").innerHTML = `<div class="feedback bad"><b>Đúng ${pct}% — cần 80%.</b>${tries >= 2 ? `<div class="words-colored">${colored}</div>` : "Nghe lại (có thể nghe chậm) rồi sửa nhé."}</div>`;
      if (tries >= 3) { $("#fb").insertAdjacentHTML("beforeend", `<div class="actions"><button class="btn ghost" id="nx">Tiếp (đã xem đáp án)</button></div>`); $("#nx").onclick = () => cb(false); }
    }
  };
}

/* =========================================================
   Phần 1: Ôn trộn — mỗi thẻ một dạng khác nhau
   ========================================================= */
const MODE_TAG = { recall: "🃏 Lật thẻ", type: "⌨️ Gõ từ", listen: "🎧 Nghe – gõ", "mcq-en": "🔤 Chọn nghĩa", "mcq-vi": "🔎 Chọn từ", letters: "🧩 Ghép chữ" };
function runReview(extra = false) {
  const t = today();
  const day = S.days[t];
  const ids = extra ? C.shuffle(Object.keys(S.cards).map(Number)).slice(0, 20) : day.plan.review.slice();
  const body = openStudy(extra ? "Ôn thêm" : "Phần 1 · Ôn trộn");
  const MODES = Object.keys(MODE_TAG);
  const queue = ids.map((id, i) => ({ id, mode: MODES[(i + (day.plan.n || 0)) % MODES.length] }));
  const total = ids.length;
  const okSet = new Set(), graded = new Set();
  if (!extra) {
    const p = (day.progress.review = day.progress.review || { ok: [], graded: [] });
    p.ok.forEach((id) => okSet.add(id));
    (p.graded || []).forEach((id) => graded.add(id));
  }
  const q = C.shuffle(queue.filter((x) => !okSet.has(x.id)));
  const show = () => {
    setProgress(okSet.size, total);
    if (!q.length) {
      if (extra) { body.innerHTML = `<div class="card celebrate"><div class="big">💪</div><h2>Ôn thêm xong!</h2><div class="actions"><button class="btn" id="fin">Đóng</button></div></div>`; $("#fin").onclick = closeStudy; return; }
      completeStep("review");
      return stepDoneScreen(body);
    }
    const item = q[0];
    const w = BY_ID[item.id];
    const mark = (ok) => {
      q.shift();
      if (!extra && !graded.has(item.id)) { C.gradeCard(S, item.id, ok, t); graded.add(item.id); day.progress.review.graded = [...graded]; }
      if (ok) { okSet.add(item.id); if (!extra) day.progress.review.ok = [...okSet]; }
      else q.push({ ...item, mode: "type" });
      save({ sync: false });
      show();
    };
    const head = `<div class="mode-tag">${MODE_TAG[item.mode]}</div>`;
    if (item.mode === "recall") {
      body.innerHTML = `${head}<div class="sub">Nhớ nghĩa của từ này?</div>
        <div class="card flash">${wordHead(w)}<span class="pos">${esc(w.pos)}</span>
        <div id="back" hidden><div class="mean">${esc(w.vi)}</div><div class="ex">${highlight(w)}</div><div class="exvi">${esc(w.exvi)}</div></div>
        <div class="speakrow"><button class="btn small ghost" id="sayW">🔊 Nghe</button></div></div>
        <div class="actions" id="a1"><button class="btn dark" id="flip">Lật thẻ — xem nghĩa</button></div>
        <div class="actions two" id="a2" hidden><button class="btn ghost" id="forgot">😕 Quên</button><button class="btn green" id="remember">😊 Nhớ</button></div>`;
      $("#sayW").onclick = () => speak(w.w);
      speak(w.w);
      $("#flip").onclick = () => { $("#back").hidden = false; $("#a1").hidden = true; $("#a2").hidden = false; };
      $("#forgot").onclick = () => mark(false);
      $("#remember").onclick = () => mark(true);
    } else if (item.mode === "type" || item.mode === "listen") {
      typeCard(body, w, item.mode === "listen" ? "Nghe – gõ lại từ" : "Gõ từ tiếng Anh có nghĩa:", mark, { listenMode: item.mode === "listen" });
      body.insertAdjacentHTML("afterbegin", head);
    } else if (item.mode === "letters") {
      lettersCard(body, w, "Ghép các chữ cái thành từ có nghĩa:", mark);
      body.insertAdjacentHTML("afterbegin", head);
    } else {
      const pool = [...new Set(Object.keys(S.cards).map(Number).concat(WORDS.slice(0, 150).map((x) => x.id)))].filter((x) => x !== w.id);
      const opts = C.shuffle([w.id, ...C.shuffle(pool).slice(0, 3)]).map((id) => ({ id, text: item.mode === "mcq-en" ? BY_ID[id].vi : BY_ID[id].w }));
      const prompt = item.mode === "mcq-en" ? `${wordHead(w)}<div class="hint">Chọn nghĩa đúng</div>` : `<div class="emo">${w.e || ""}</div><div class="mean" style="margin:0">${esc(w.vi)}</div><div class="hint">Chọn từ tiếng Anh đúng</div>`;
      if (item.mode === "mcq-en") speak(w.w);
      mcqCard(body, head, prompt, opts, w.id, (ok, fb) => {
        fb.innerHTML = `<div class="feedback ${ok ? "ok" : "bad"}"><b>${ok ? "✓ " + praise() : "✗ Sai"}</b>${esc(w.w)} ${esc(w.ipa)} — ${esc(w.vi)}</div><div class="actions"><button class="btn" id="nx">Tiếp →</button></div>`;
        $("#nx").onclick = () => mark(ok);
      }, { sayOnAnswer: w.w });
    }
  };
  show();
}

/* =========================================================
   Phần 2: Từ mới
   ========================================================= */
function runNew() {
  const t = today();
  const day = S.days[t];
  const ids = day.plan.newIds;
  const body = openStudy("Phần 2 · Từ mới");
  if (!ids.length) {
    completeStep("new");
    body.innerHTML = `<div class="card celebrate"><div class="big">🧘</div><h2>Hôm nay tạm dừng từ mới</h2><p>Anh đang có nhiều từ cần ôn. Phần này được tính là xong.</p><div class="actions"><button class="btn" id="fin">Tiếp</button></div></div>`;
    $("#fin").onclick = () => stepDoneScreen(body);
    return;
  }
  const p = (day.progress.new = day.progress.new || { i: 0, phase: "learn", mastered: [] });
  const total = ids.length * 2;
  const dotRow = (cur) => `<div class="dots">${ids.map((_, i) => `<i class="${i < cur ? "on" : i === cur ? "cur" : ""}"></i>`).join("")}</div>`;
  const PRACTICE = ["type", "letters", "listen"];
  const learnWord = () => {
    if (p.i >= ids.length) { p.phase = "drill"; save({ sync: false }); return drill(); }
    setProgress(p.i, total);
    const w = BY_ID[ids[p.i]];
    let sub = 0;
    const next = () => { sub++; render(); };
    const render = () => {
      if (sub === 0) {
        body.innerHTML = `${dotRow(p.i)}<div class="sub">Từ ${p.i + 1}/${ids.length} · Xem – nghe – hình dung</div>
          <div class="card flash tape" style="--tape:#e1d8f4">${wordHead(w)}<span class="pos">${esc(w.pos)}</span>
          <div class="mean">${esc(w.vi)}</div><div class="ex">${highlight(w)}</div><div class="exvi">${esc(w.exvi)}</div>
          <div class="speakrow"><button class="btn small ghost" id="sw">🔊 Từ</button><button class="btn small ghost" id="ss">🔊 Câu</button><button class="btn small ghost" id="sl">🐢 Chậm</button><a class="btn small ghost" target="_blank" rel="noopener" href="${yg(w)}">🎬 Video thật</a></div>
          <div class="tipline">💭 Hình dung ${w.e || ""} rồi tự đặt 1 câu trong đầu về công việc của anh với từ này.</div></div>
          <div class="actions"><button class="btn" id="go">Tôi đã nghe → Đọc to</button></div>`;
        $("#sw").onclick = () => speak(w.w);
        $("#ss").onclick = () => speak(w.ex);
        $("#sl").onclick = () => speak(w.ex, 0.7);
        speak(w.w);
        $("#go").onclick = next;
      } else if (sub === 1) {
        speakWordCard(body, w, dotRow(p.i), next);
      } else {
        const mode = PRACTICE[(p.i + (day.plan.n || 0)) % PRACTICE.length];
        const done = () => { p.i++; save({ sync: false }); learnWord(); };
        if (mode === "letters") lettersCard(body, w, `Từ ${p.i + 1}/${ids.length} · Ghép chữ thành từ vừa học`, done);
        else typeCard(body, w, `Từ ${p.i + 1}/${ids.length} · ${mode === "listen" ? "Nghe – gõ lại từ vừa học" : "Gõ lại từ vừa học"}`, done, { listenMode: mode === "listen" });
        body.insertAdjacentHTML("afterbegin", dotRow(p.i));
      }
    };
    render();
  };
  const drill = () => {
    const kind = ["type", "match", "listen"][(day.plan.n || 0) % 3];
    const finishAll = () => { ids.forEach((id) => C.learnCard(S, id, t)); completeStep("new"); stepDoneScreen(body); };
    if (kind === "match") {
      body.innerHTML = `<div class="card celebrate"><div class="big">⚡</div><h2>Vòng thành thạo: ghép cặp tốc độ</h2><p>Ghép ${ids.length} từ với nghĩa, chia 3 vòng. Từ nào ghép nhầm sẽ phải làm lại.</p><div class="actions"><button class="btn" id="st">Bắt đầu</button></div></div>`;
      $("#st").onclick = () => {
        const go = (list) => matchGame(body, C.shuffle(list), "", (r) => {
          setProgress(total, total);
          if (r.wrongIds.length) {
            body.innerHTML = `<div class="card celebrate"><div class="big">🔁</div><h2>${r.secs}s · sai ${r.mistakes}</h2><p>Còn ${r.wrongIds.length} từ ghép nhầm — làm lại các từ đó nhé.</p><div class="actions"><button class="btn" id="again">Làm lại</button></div></div>`;
            $("#again").onclick = () => go(r.wrongIds.concat(C.shuffle(ids.filter((x) => !r.wrongIds.includes(x))).slice(0, Math.max(0, 5 - r.wrongIds.length))));
          } else finishAll();
        });
        go(ids);
      };
      return;
    }
    const mastered = new Set(p.mastered);
    const q = C.shuffle(ids.filter((id) => !mastered.has(id)));
    const one = () => {
      setProgress(ids.length + mastered.size, total);
      if (!q.length) return finishAll();
      const id = q.shift();
      typeCard(body, BY_ID[id], `Vòng thành thạo · còn ${q.length + 1} từ`, (first) => {
        if (first) { mastered.add(id); p.mastered = [...mastered]; save({ sync: false }); } else q.push(id);
        one();
      }, { listenMode: kind === "listen" });
    };
    body.innerHTML = `<div class="card celebrate"><div class="big">🎯</div><h2>Vòng thành thạo${kind === "listen" ? ": nghe – gõ" : ""}</h2><p>${kind === "listen" ? "Nghe từng từ và gõ lại." : "Nhìn nghĩa và gõ lại từ."} Từ nào sai sẽ quay lại cho đến khi anh đúng ngay lần đầu.</p><div class="actions"><button class="btn" id="st">Bắt đầu</button></div></div>`;
    $("#st").onclick = one;
  };
  if (p.phase === "drill") drill(); else learnWord();
}

/* =========================================================
   Phần 3: Ngữ cảnh (xoay vòng)
   ========================================================= */
async function getStory(kind) {
  const t = today();
  const day = S.days[t];
  day.progress.story = day.progress.story || {};
  if (day.progress.story[kind]) return day.progress.story[kind];
  let st = null;
  const ids = day.plan.newIds.length ? day.plan.newIds : day.plan.review;
  if (connected()) {
    try {
      const r = await api("/api/story", { method: "POST", body: JSON.stringify({ date: t, kind, words: ids.slice(0, 8).map((id) => ({ w: BY_ID[id].w, vi: BY_ID[id].vi })) }) });
      if (r.data && Array.isArray(r.data.lines) && r.data.lines.length && Array.isArray(r.data.questions)) st = r.data;
    } catch (e) { console.warn("story", e); }
  }
  if (!st) st = C.fallbackStory(ids.length ? ids : Object.keys(S.cards).map(Number).slice(0, 6), BY_ID);
  day.progress.story[kind] = st;
  save({ sync: false });
  return st;
}
async function runStory(kind) {
  const body = openStudy(kind === "email" ? "Phần 3 · Email công sở" : "Phần 3 · Hội thoại");
  body.innerHTML = `<div class="card celebrate"><div class="big">🧑‍🍳</div><h2>Đầu bếp AI đang viết bài hôm nay…</h2><p>Dùng đúng các từ anh vừa học, chủ đề theo xu hướng.</p></div>`;
  const st = await getStory(kind);
  const day = S.days[today()];
  const p = (day.progress.storyRun = day.progress.storyRun || { phase: "read", qi: 0 });
  const targets = (day.plan.newIds.length ? day.plan.newIds : day.plan.review).map((id) => BY_ID[id]);
  const mark = (txt) => {
    let h = esc(txt);
    for (const w of targets) {
      const toks = C.norm(w.w).split(" ").filter(Boolean).map((x) => x.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
      if (!toks.length) continue;
      const re = new RegExp("\\b(" + toks.join("\\W+") + "[a-z]*)", "i");
      h = h.replace(re, "<mark>$1</mark>");
    }
    return h;
  };
  const isDialogue = (st.kind || kind) === "dialogue";
  const readView = () => {
    setProgress(0, 2);
    body.innerHTML = `<div class="sub">${st.offline ? "Chế độ offline — kết nối máy chủ để có bài AI mới mỗi ngày" : "Chủ đề: " + esc(st.topic || "")}</div>
      <div class="card story"><h3>${kind === "email" ? "📧" : "💬"} ${esc(st.title || "")}</h3>
      ${st.lines.map((l, i) => `<div class="line ${l.speaker === "B" ? "b" : ""} ${!isDialogue ? "n" : ""}" data-li="${i}">
        ${isDialogue ? `<span class="who">${esc(l.name || l.speaker)}</span>` : ""}
        <div class="bubble"><div class="en">${mark(l.text)}</div><div class="vi" hidden>${esc(l.vi || "")}</div></div>
        <button class="icon-btn" data-play="${i}" aria-label="Nghe">🔊</button></div>`).join("")}
      </div>
      <p class="hint" style="text-align:center">Chạm vào câu để xem nghĩa · từ tô vàng là từ hôm nay</p>
      <div class="actions two"><button class="btn ghost" id="playAll">▶ Nghe cả bài</button><button class="btn" id="toQ">Trả lời câu hỏi →</button></div>`;
    body.querySelectorAll(".bubble").forEach((b) => b.onclick = () => { const v = b.querySelector(".vi"); v.hidden = !v.hidden; });
    body.querySelectorAll("[data-play]").forEach((b) => b.onclick = () => { const l = st.lines[Number(b.dataset.play)]; speak(l.text, null, l.speaker === "B"); });
    $("#playAll").onclick = async () => {
      for (let i = 0; i < st.lines.length; i++) {
        if (!$("#playAll")) return;
        const el = body.querySelector(`[data-li="${i}"]`);
        if (el) el.classList.add("playing");
        await speak(st.lines[i].text, null, st.lines[i].speaker === "B");
        if (el) el.classList.remove("playing");
      }
    };
    $("#toQ").onclick = () => { p.phase = "q"; save({ sync: false }); questions(); };
  };
  const questions = () => {
    const qs = st.questions || [];
    if (p.qi >= qs.length) { completeStep("write"); return stepDoneScreen(body); }
    setProgress(1 + p.qi / Math.max(1, qs.length), 2);
    const q = qs[p.qi];
    const opts = q.options.map((o, i) => ({ id: i, text: o }));
    mcqCard(body, `<div class="sub">Câu hỏi ${p.qi + 1}/${qs.length} · kiểu TOEIC Part 3/7</div>`, `<div class="ex" style="font-size:19px;font-weight:600">${esc(q.q)}</div><button class="btn small ghost" id="reread" style="margin-top:10px">📖 Xem lại bài</button>`, opts, q.answer, (ok, fb) => {
      fb.innerHTML = `<div class="feedback ${ok ? "ok" : "bad"}"><b>${ok ? "✓ " + praise() : "✗ Chưa đúng"}</b>${esc(q.explain || "")}</div><div class="actions"><button class="btn" id="nx">Tiếp →</button></div>`;
      $("#nx").onclick = () => { p.qi++; save({ sync: false }); questions(); };
    });
    $("#reread").onclick = () => { readView(); const b = $("#toQ"); b.textContent = "Quay lại câu hỏi →"; b.onclick = questions; };
  };
  if (p.phase === "q") questions(); else readView();
}
function runWrite() {
  const t = today();
  const day = S.days[t];
  const ids = day.plan.writeIds;
  const body = openStudy("Phần 3 · Viết câu");
  const p = (day.progress.write = day.progress.write || { i: 0 });
  const one = () => {
    setProgress(p.i, ids.length);
    if (p.i >= ids.length) { completeStep("write"); return stepDoneScreen(body); }
    const w = BY_ID[ids[p.i]];
    body.innerHTML = `<div class="sub">Câu ${p.i + 1}/${ids.length} · Viết 1 câu về cuộc sống/công việc của anh</div>
      <div class="card flash" style="min-height:0">${wordHead(w, false)}<div class="mean" style="font-size:17px">${esc(w.vi)}</div>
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
        try { const res = await api("/api/grade", { method: "POST", body: JSON.stringify({ word: w.w, meaning: w.vi, sentence, example: w.ex }) }); r = res.data; if (r.error) throw new Error(r.error); }
        catch (e) { r = null; console.warn(e); }
      }
      if (!r) { r = C.offlineSentenceCheck(sentence, w.w, w.ex); offline = true; }
      S.writes.push({ d: t, w: w.w, s: sentence, score: r.score ?? null, pass: !!r.pass });
      const fixed = r.corrected && C.norm(r.corrected) !== C.norm(sentence);
      $("#fb").innerHTML = `<div class="feedback ${r.pass ? "ok" : "bad"}">
        <b>${r.pass ? "✓ Đạt" : "✗ Chưa đạt"}${r.score != null ? ` · ${r.score}/10` : ""}${offline ? " · chấm offline" : ""}</b>
        ${fixed ? `<div>Sửa lại: <i>${esc(r.corrected)}</i> <button class="icon-btn mini" data-say="c">🔊</button></div>` : ""}
        ${r.better ? `<div>Tự nhiên hơn: <i>${esc(r.better)}</i> <button class="icon-btn mini" data-say="b">🔊</button></div>` : ""}
        <div style="margin-top:4px">${esc(r.explain || "")}</div></div>`;
      $("#fb").querySelectorAll("[data-say]").forEach((b) => b.onclick = () => speak(b.dataset.say === "c" ? r.corrected : r.better));
      if (r.pass) { btn.outerHTML = `<button class="btn green" id="nx">Câu tiếp →</button>`; $("#nx").onclick = () => { p.i++; save(); one(); }; }
      else { btn.disabled = false; btn.textContent = "Viết lại & chấm lại"; ta.focus(); }
      save({ sync: false });
    };
  };
  one();
}
function sentencePool() {
  const day = S.days[today()];
  const ids = day.plan.newIds.length ? day.plan.newIds : day.plan.review;
  return C.shuffle(ids).slice(0, 5).map((id) => BY_ID[id]);
}
function runScramble() {
  const day = S.days[today()];
  const body = openStudy("Phần 3 · Xếp câu");
  const p = (day.progress.scramble = day.progress.scramble || { list: sentencePool().map((w) => w.id), i: 0 });
  save({ sync: false });
  const one = () => {
    setProgress(p.i, p.list.length);
    if (p.i >= p.list.length) { completeStep("write"); return stepDoneScreen(body); }
    const w = BY_ID[p.list[p.i]];
    scrambleCard(body, w.ex, w.exvi, `<div class="mode-tag">🧩 Câu ${p.i + 1}/${p.list.length}</div>`, () => { p.i++; save({ sync: false }); one(); });
  };
  one();
}
function runDictation() {
  const day = S.days[today()];
  const body = openStudy("Phần 3 · Nghe – chép");
  const p = (day.progress.dict = day.progress.dict || { list: sentencePool().map((w) => w.id), i: 0 });
  save({ sync: false });
  const one = () => {
    setProgress(p.i, p.list.length);
    if (p.i >= p.list.length) { completeStep("write"); return stepDoneScreen(body); }
    const w = BY_ID[p.list[p.i]];
    dictationCard(body, w.ex, w.exvi, `<div class="mode-tag">🎧 Câu ${p.i + 1}/${p.list.length}</div>`, () => { p.i++; save({ sync: false }); one(); });
  };
  one();
}

/* =========================================================
   Phần 4: Bật tiếng nói (xoay vòng)
   ========================================================= */
function runSpeak() {
  const day = S.days[today()];
  const ids = day.plan.speakIds;
  const body = openStudy("Phần 4 · Đọc to");
  const p = (day.progress.speak = day.progress.speak || { i: 0 });
  const one = () => {
    setProgress(p.i, ids.length);
    if (p.i >= ids.length) { completeStep("speak"); return stepDoneScreen(body); }
    const w = BY_ID[ids[p.i]];
    speakSentenceCard(body, w.ex, w.exvi, `<div class="mode-tag">🎤 Câu ${p.i + 1}/${ids.length}</div>`, () => { p.i++; save({ sync: false }); one(); });
  };
  one();
}
async function runFreeSpeak() {
  const day = S.days[today()];
  const body = openStudy("Phần 4 · Nói tự do");
  body.innerHTML = `<div class="card celebrate"><div class="big">🗣️</div><h2>Chuẩn bị câu hỏi…</h2></div>`;
  const st = await getStory("dialogue");
  const ids = day.plan.newIds.length ? day.plan.newIds : day.plan.review;
  const w2 = BY_ID[ids[1] || ids[0]];
  const prompts = [st.speakPrompt && st.speakPrompt.q ? st.speakPrompt : { q: "Tell me about your work today.", vi: "Kể về công việc hôm nay của anh.", hint: "Today I ..." },
    { q: `Talk about your job or your family. Use the word "${w2 ? w2.w : "busy"}".`, vi: `Nói về công việc hoặc gia đình anh, dùng từ “${w2 ? w2.w : "busy"}” (${w2 ? w2.vi : ""}).`, hint: "Nói 2–3 câu ngắn, chậm và rõ." }];
  const p = (day.progress.free = day.progress.free || { i: 0 });
  const one = () => {
    setProgress(p.i, prompts.length);
    if (p.i >= prompts.length) { completeStep("speak"); return stepDoneScreen(body); }
    const pr = prompts[p.i];
    let recog = null;
    const advance = () => { p.i++; save({ sync: false }); one(); };
    body.innerHTML = `<div class="mode-tag">🗣️ Câu hỏi ${p.i + 1}/${prompts.length}</div><div class="sub">Trả lời bằng giọng nói (2–3 câu)</div>
      <div class="card flash" style="min-height:0"><div class="ex" style="font-size:20px;font-weight:700">${esc(pr.q)}</div><div class="exvi">${esc(pr.vi || "")}</div>
      <div class="speakrow"><button class="btn small ghost" id="sq">🔊 Nghe câu hỏi</button></div>
      <div class="tipline">💡 ${esc(pr.hint || "")}</div>
      <div style="margin-top:14px">${canListen ? `<button class="mic" id="mic">🎤</button>` : ""}</div>
      <div class="heard" id="heard">${canListen ? "Bấm micro, nói xong bấm lần nữa để dừng" : "Máy không nhận giọng — anh nói to rồi gõ lại câu trả lời"}</div></div>
      <textarea class="input" id="ta" rows="3" placeholder="Câu trả lời của anh (tự điền khi nói, có thể sửa)" style="margin-top:12px;font-size:16px"></textarea>
      <div id="fb"></div><div class="actions"><button class="btn" id="g">🤖 Nhận xét</button></div>`;
    $("#sq").onclick = () => speak(pr.q);
    speak(pr.q);
    if (canListen) {
      const mic = $("#mic");
      mic.onclick = () => {
        if (recog) { try { recog.stop(); } catch {} return; }
        mic.classList.add("listening"); $("#heard").textContent = "Đang nghe… bấm micro để dừng";
        recog = listen((alts) => { mic.classList.remove("listening"); recog = null; $("#ta").value = alts[0]; $("#heard").textContent = "Xong — kiểm tra lại chữ rồi bấm Nhận xét"; },
          (err) => { mic.classList.remove("listening"); recog = null; $("#heard").textContent = err === "nomatch" ? "Chưa nghe thấy gì, thử lại nhé" : "Lỗi micro: " + err; }, { long: true });
      };
    }
    $("#g").onclick = async () => {
      const txt = $("#ta").value.trim();
      if (txt.split(/\s+/).length < 4) { toast("Nói dài hơn chút nhé (ít nhất 4–5 từ)"); return; }
      const btn = $("#g"); btn.disabled = true; btn.textContent = "Đang nghe lại…";
      let r = null;
      if (connected()) { try { const res = await api("/api/speak-feedback", { method: "POST", body: JSON.stringify({ question: pr.q, transcript: txt, words: ids.slice(0, 5).map((id) => BY_ID[id].w) }) }); r = res.data; if (r.error) r = null; } catch {} }
      if (!r) r = { pass: txt.split(/\s+/).length >= 6, feedback: "Chế độ offline: đã ghi nhận câu trả lời. Hãy đọc to lại câu của mình 2 lần thật rõ.", better: "" };
      $("#fb").innerHTML = `<div class="feedback ${r.pass ? "ok" : "bad"}"><b>${r.pass ? "✓ Tốt lắm" : "Cố thêm chút nữa"}${r.score != null ? " · " + r.score + "/10" : ""}</b>
        ${r.corrected && C.norm(r.corrected) !== C.norm(txt) ? `<div>Sửa lại: <i>${esc(r.corrected)}</i></div>` : ""}
        ${r.better ? `<div>Câu mẫu: <i>${esc(r.better)}</i> <button class="icon-btn mini" id="sayB">🔊</button></div>` : ""}
        <div style="margin-top:4px">${esc(r.feedback || "")}</div></div>
        <div class="actions two">${r.better ? `<button class="btn ghost" id="shadow">🎤 Đọc theo câu mẫu</button>` : ""}<button class="btn green" id="nx">Tiếp →</button></div>`;
      const sb = $("#sayB"); if (sb) sb.onclick = () => speak(r.better);
      const sh = $("#shadow"); if (sh) sh.onclick = () => speakSentenceCard(body, r.better, "", `<div class="mode-tag">🔁 Đọc theo câu mẫu</div>`, advance, { prompt: "Đọc to câu mẫu cho trôi chảy" });
      $("#nx").onclick = advance;
      btn.remove();
    };
  };
  one();
}
async function runRoleplay() {
  const day = S.days[today()];
  const body = openStudy("Phần 4 · Nhập vai");
  body.innerHTML = `<div class="card celebrate"><div class="big">🎭</div><h2>Đang dựng kịch bản…</h2></div>`;
  const st = await getStory("dialogue");
  const lines = st.lines || [];
  const myIdx = lines.map((l, i) => (l.speaker === "B" && i > 0 ? i : -1)).filter((i) => i >= 0).slice(0, 5);
  if (!myIdx.length) return runSpeak();
  const p = (day.progress.role = day.progress.role || { k: 0 });
  const one = async () => {
    setProgress(p.k, myIdx.length);
    if (p.k >= myIdx.length) { completeStep("speak"); return stepDoneScreen(body); }
    const li = myIdx[p.k];
    const prev = lines[li - 1];
    const me = lines[li];
    const header = `<div class="mode-tag">🎭 Lượt ${p.k + 1}/${myIdx.length} · anh là <b>${esc(me.name || "B")}</b></div>
      ${prev ? `<div class="card line-prev"><span class="who">${esc(prev.name || prev.speaker)}</span> ${esc(prev.text)} <button class="icon-btn mini" id="pp">🔊</button></div>` : ""}`;
    speakSentenceCard(body, me.text, me.vi, header, () => { p.k++; save({ sync: false }); one(); }, { prompt: "Đến lượt anh — đọc câu trả lời", autoplay: false });
    if (prev) { const b = $("#pp"); if (b) b.onclick = () => speak(prev.text); await speak(prev.text); }
  };
  one();
}

/* =========================================================
   Phần 5: Thử thách (xoay vòng)
   ========================================================= */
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
      $("#nx").onclick = () => stepDoneScreen(body);
      return;
    }
    const q = list[p.i];
    const isRetry = p.i >= p.qs.length;
    const w = BY_ID[q.id];
    let prompt, optText;
    if (q.type === "en2vi") { prompt = `${wordHead(w)}<div class="hint">Chọn nghĩa đúng</div>`; optText = (o) => o.vi; }
    else if (q.type === "vi2en") { prompt = `<div class="emo">${w.e || ""}</div><div class="mean" style="margin:0">${esc(w.vi)}</div><div class="hint">Chọn từ tiếng Anh đúng</div>`; optText = (o) => o.w; }
    else if (q.type === "blank") { prompt = `<div class="ex" style="font-size:19px">${esc(C.blankSentence(w))}</div><div class="exvi">${esc(w.exvi)}</div><div class="hint">Chọn từ điền vào chỗ trống</div>`; optText = (o) => o.w; }
    else { prompt = `<button class="mic" id="play" style="font-size:30px">🔊</button><div class="hint">Nghe và chọn nghĩa đúng</div>`; optText = (o) => `${o.e || ""} ${o.vi}`; }
    const opts = q.options.map((id) => ({ id, text: optText(BY_ID[id]) }));
    mcqCard(body, `<div class="sub">${isRetry ? "Làm lại câu sai" : `Câu ${p.i + 1}/${p.qs.length}`}</div>`, prompt, opts, w.id, (ok, fb) => {
      if (!isRetry) {
        if (ok) p.score++;
        else { p.retry.push({ ...q, options: C.shuffle(q.options) }); if (S.cards[w.id] && S.cards[w.id].lv > 1) C.gradeCard(S, w.id, false, t); }
      } else if (!ok) p.retry.push({ ...q, options: C.shuffle(q.options) });
      if (q.type !== "listen") speak(w.w);
      fb.innerHTML = `<div class="feedback ${ok ? "ok" : "bad"}"><b>${ok ? "✓ " + praise() : "✗ Sai"}</b>${w.e || ""} ${esc(w.w)} ${esc(w.ipa)} — ${esc(w.vi)}</div><div class="actions"><button class="btn" id="nx">Tiếp →</button></div>`;
      $("#nx").onclick = () => { p.i++; save({ sync: false }); one(); };
      save({ sync: false });
    });
    if (q.type === "listen") { $("#play").onclick = () => speak(w.w); speak(w.w); }
  };
  one();
}
function runMatch() {
  const t = today();
  const day = S.days[t];
  const body = openStudy("Phần 5 · Ghép cặp tốc độ");
  const fresh = day.plan.newIds.slice();
  const old = C.shuffle(Object.keys(S.cards).map(Number).filter((id) => !fresh.includes(id)));
  let ids = C.shuffle(fresh).slice(0, 10);
  ids = ids.concat(old.slice(0, 15 - ids.length));
  if (ids.length < 5) ids = ids.concat(WORDS.slice(0, 10).map((w) => w.id).filter((x) => !ids.includes(x))).slice(0, 10);
  const best = S.best.match;
  body.innerHTML = `<div class="card celebrate"><div class="big">⚡</div><h2>Ghép cặp tốc độ</h2><p>${ids.length} từ trộn mới + cũ, chia ${Math.ceil(ids.length / 5)} vòng.<br>${best ? `Kỷ lục của anh: <b>${best}s</b>` : "Lập kỷ lục đầu tiên nào!"}</p><div class="actions"><button class="btn" id="st">Bắt đầu</button></div></div>`;
  $("#st").onclick = () => matchGame(body, ids, "", (r) => {
    r.wrongIds.forEach((id) => { if (S.cards[id] && S.cards[id].lv > 1) C.gradeCard(S, id, false, t); });
    const isRec = !best || r.secs < best;
    if (isRec) S.best.match = r.secs;
    completeStep("quiz");
    body.innerHTML = `<div class="card celebrate"><div class="big">${isRec ? "🥇" : "⚡"}</div><h2>${r.secs} giây · sai ${r.mistakes}</h2><p>${isRec ? "Kỷ lục mới!" : `Kỷ lục: ${best}s`}${r.wrongIds.length ? `<br>Từ ghép nhầm: ${r.wrongIds.map((id) => esc(BY_ID[id].w)).join(", ")} — sẽ ôn lại sớm.` : ""}</p><div class="actions"><button class="btn" id="nx">Tiếp</button></div></div>`;
    $("#nx").onclick = () => stepDoneScreen(body);
  });
}
function runMatchExtra() {
  const body = openStudy("Ghép cặp (ôn thêm)");
  const ids = C.shuffle(Object.keys(S.cards).map(Number)).slice(0, 15);
  if (ids.length < 5) { body.innerHTML = `<div class="empty">Cần học ít nhất 5 từ trước đã.</div>`; return; }
  matchGame(body, ids, "", (r) => {
    body.innerHTML = `<div class="card celebrate"><div class="big">⚡</div><h2>${r.secs} giây · sai ${r.mistakes}</h2><div class="actions"><button class="btn" id="fin">Đóng</button></div></div>`;
    $("#fin").onclick = closeStudy;
  });
}

/* =========================================================
   Khởi động
   ========================================================= */
async function boot() {
  loadLocal();
  $("#view").innerHTML = `<div class="empty">Đang tải kho từ...</div>`;
  try { WORDS = await (await fetch("data/words.json", { cache: "no-cache" })).json(); }
  catch { $("#view").innerHTML = `<div class="empty">Không tải được dữ liệu từ vựng. Kiểm tra mạng rồi mở lại.</div>`; return; }
  BY_ID = Object.fromEntries(WORDS.map((w) => [w.id, w]));
  route();
  if (await pullState()) route();
  if ("serviceWorker" in navigator) navigator.serviceWorker.register("sw.js").catch((e) => console.warn("sw", e));
  let lastDay = today();
  document.addEventListener("visibilitychange", async () => {
    if (document.visibilityState !== "visible") return;
    if (study.hidden && (await pullState())) route();
    if (today() !== lastDay && study.hidden) { lastDay = today(); route(); }
  });
}
boot();
