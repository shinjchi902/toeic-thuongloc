/**
 * TOEIC Thương Lộc — Cloudflare Worker
 * - Đồng bộ tiến độ học giữa các thiết bị (KV: DB)
 * - Gửi thông báo đẩy nhắc học (Web Push, tự tạo khóa VAPID)
 * - Chấm câu bằng Gemini (giấu API key)
 *
 * Cần cấu hình trong Cloudflare:
 *   KV binding  : DB
 *   Secret      : APP_TOKEN       (mật khẩu riêng của anh, tự đặt)
 *   Secret      : GEMINI_API_KEY  (lấy ở Google AI Studio)
 *   Variable    : GEMINI_MODEL    (không bắt buộc, mặc định gemini-3.5-flash-lite)
 *   Cron trigger: *\/15 * * * *
 */

const DEFAULT_SETTINGS = {
  tzOffset: 420, // phút, UTC+7
  reminders: ["06:45", "12:15", "21:30"],
  nag: { enabled: true, start: "20:00", every: 30, end: "23:00" },
  offDays: [], // 0=CN ... 6=T7
  push: true,
};
const STEPS_TOTAL = 5;

export default {
  async fetch(req, env) {
    if (req.method === "OPTIONS") return cors(new Response(null, { status: 204 }));
    const url = new URL(req.url);
    try {
      if (url.pathname === "/" || url.pathname === "/api/ping-public") {
        return json({ ok: true, app: "toeic-thuongloc-worker" });
      }
      if (!url.pathname.startsWith("/api/")) return json({ error: "not found" }, 404);
      if (!authorized(req, env)) return json({ error: "Sai mã bí mật (APP_TOKEN)" }, 401);

      const p = url.pathname;
      if (p === "/api/ping") return json({ ok: true, gemini: !!env.GEMINI_API_KEY, now: Date.now() });
      if (p === "/api/vapid") return json({ publicKey: (await getVapid(env)).publicKey });
      if (p === "/api/state" && req.method === "GET") {
        const s = await env.DB.get("state", "json");
        return json(s || { state: null, updatedAt: 0 });
      }
      if (p === "/api/state" && req.method === "PUT") {
        const body = await req.json();
        const cur = await env.DB.get("state", "json");
        if (cur && cur.updatedAt > (body.updatedAt || 0) && !body.force) {
          return json({ ok: false, conflict: true, server: cur }, 409);
        }
        await env.DB.put("state", JSON.stringify({ state: body.state, updatedAt: body.updatedAt || Date.now() }));
        return json({ ok: true });
      }
      if (p === "/api/subscribe" && req.method === "POST") {
        const { subscription } = await req.json();
        if (!subscription || !subscription.endpoint) return json({ error: "subscription thiếu" }, 400);
        const subs = (await env.DB.get("subs", "json")) || [];
        const rest = subs.filter((s) => s.endpoint !== subscription.endpoint);
        rest.push(subscription);
        await env.DB.put("subs", JSON.stringify(rest.slice(-5)));
        return json({ ok: true, count: rest.length });
      }
      if (p === "/api/unsubscribe" && req.method === "POST") {
        const { endpoint } = await req.json();
        const subs = (await env.DB.get("subs", "json")) || [];
        await env.DB.put("subs", JSON.stringify(subs.filter((s) => s.endpoint !== endpoint)));
        return json({ ok: true });
      }
      if (p === "/api/test-push" && req.method === "POST") {
        const r = await pushAll(env, { title: "🍰 Thử thông báo", body: "Thông báo đã hoạt động! Hẹn anh ở miếng bánh hôm nay.", tag: "test" });
        return json(r);
      }
      if (p === "/api/grade" && req.method === "POST") {
        const body = await req.json();
        return json(await grade(env, body));
      }
      if (p === "/api/story" && req.method === "POST") {
        const body = await req.json();
        return json(await story(env, body));
      }
      if (p === "/api/speak-feedback" && req.method === "POST") {
        const body = await req.json();
        return json(await speakFeedback(env, body));
      }
      return json({ error: "not found" }, 404);
    } catch (e) {
      return json({ error: String(e && e.message || e) }, 500);
    }
  },

  async scheduled(event, env, ctx) {
    ctx.waitUntil(runReminders(env, Date.now()));
  },
};

/* ----------------------------- tiện ích ----------------------------- */
function cors(res) {
  res.headers.set("Access-Control-Allow-Origin", "*");
  res.headers.set("Access-Control-Allow-Methods", "GET,POST,PUT,OPTIONS");
  res.headers.set("Access-Control-Allow-Headers", "Authorization,Content-Type");
  res.headers.set("Access-Control-Max-Age", "86400");
  return res;
}
function json(obj, status = 200) {
  return cors(new Response(JSON.stringify(obj), { status, headers: { "Content-Type": "application/json; charset=utf-8" } }));
}
function authorized(req, env) {
  const h = req.headers.get("Authorization") || "";
  const t = h.replace(/^Bearer\s+/i, "");
  return !!env.APP_TOKEN && t.length > 0 && timingSafeEqual(t, env.APP_TOKEN);
}
function timingSafeEqual(a, b) {
  if (a.length !== b.length) return false;
  let r = 0;
  for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return r === 0;
}
const enc = new TextEncoder();
function b64u(buf) {
  const bytes = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
function unb64u(str) {
  const s = str.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((str.length + 3) % 4);
  const bin = atob(s);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}
function concat(...arrs) {
  const len = arrs.reduce((n, a) => n + a.length, 0);
  const out = new Uint8Array(len);
  let o = 0;
  for (const a of arrs) { out.set(a, o); o += a.length; }
  return out;
}
const toMin = (hhmm) => { const [h, m] = String(hhmm).split(":").map(Number); return h * 60 + (m || 0); };

/* ----------------------------- nhắc học ----------------------------- */
export function localNow(nowMs, tzOffset) {
  const d = new Date(nowMs + tzOffset * 60000);
  const date = d.toISOString().slice(0, 10);
  return { date, minutes: d.getUTCHours() * 60 + d.getUTCMinutes(), dow: d.getUTCDay() };
}

/** Quyết định có gửi nhắc ở lần chạy này không. Hàm thuần để dễ kiểm thử. */
export function decideReminder(state, sentKeys, nowMs) {
  const st = (state && state.settings) || {};
  const s = { ...DEFAULT_SETTINGS, ...st, nag: { ...DEFAULT_SETTINGS.nag, ...(st.nag || {}) } };
  if (s.push === false) return null;
  const { date, minutes, dow } = localNow(nowMs, s.tzOffset);
  if ((s.offDays || []).includes(dow)) return null;
  const day = (state && state.days && state.days[date]) || {};
  if (day.done) return null;
  const doneSteps = Object.values(day.steps || {}).filter(Boolean).length;

  const n = s.nag;
  let nagKey = null, slot = 0;
  if (n.enabled) {
    const a = toMin(n.start), b = toMin(n.end), every = Math.max(15, Number(n.every) || 30);
    if (minutes >= a && minutes < b) {
      slot = Math.floor((minutes - a) / every);
      nagKey = `${date}|n|${slot}`;
    }
  }
  for (const r of s.reminders || []) {
    const m = toMin(r);
    const key = `${date}|r|${r}`;
    if (minutes >= m && minutes < m + 15 && !sentKeys.includes(key)) {
      // đánh dấu luôn lượt nhắc liên tục cùng khung giờ để không gửi dồn
      return { key, also: nagKey ? [nagKey] : [], date, kind: "reminder", doneSteps };
    }
  }
  if (nagKey && !sentKeys.includes(nagKey)) return { key: nagKey, also: [], date, kind: "nag", doneSteps, slot };
  return null;
}

export function reminderMessage(d) {
  const left = STEPS_TOTAL - d.doneSteps;
  if (d.kind === "reminder") {
    if (d.doneSteps === 0) return { title: "🍰 Đến giờ ăn miếng bánh hôm nay!", body: "Khoảng 45 phút, chia nhỏ 5 phần. Bắt đầu phần đầu tiên nhé anh." };
    return { title: "🍰 Tiếp tục miếng bánh nào!", body: `Anh đã xong ${d.doneSteps}/${STEPS_TOTAL} phần. Còn ${left} phần nữa thôi.` };
  }
  const lines = [
    `Hôm nay còn ${left}/${STEPS_TOTAL} phần chưa xong. Làm nốt trước khi ngủ nhé!`,
    `Đừng để miếng bánh hôm nay bị bỏ dở — còn ${left} phần.`,
    `Ôn hôm nay là để không quên từ hôm qua. Còn ${left} phần!`,
    `Chỉ cần mở app và làm tiếp phần ${d.doneSteps + 1}. Nhanh thôi anh!`,
  ];
  return { title: "⏰ Chưa xong bài hôm nay", body: lines[(d.slot || 0) % lines.length] };
}

async function runReminders(env, nowMs) {
  const wrap = await env.DB.get("state", "json");
  const state = wrap && wrap.state;
  if (!state) return;
  const sent = (await env.DB.get("sent", "json")) || [];
  const d = decideReminder(state, sent, nowMs);
  if (!d) return;
  const msg = reminderMessage(d);
  await pushAll(env, { ...msg, tag: "nhac-hoc", url: "./#/" });
  const keep = sent.filter((k) => k.startsWith(d.date)).concat(d.key, d.also || []);
  await env.DB.put("sent", JSON.stringify(keep));
}

/* ----------------------------- Web Push ----------------------------- */
async function getVapid(env) {
  let v = await env.DB.get("vapid", "json");
  if (v) return v;
  const kp = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
  const jwk = await crypto.subtle.exportKey("jwk", kp.privateKey);
  const raw = new Uint8Array(await crypto.subtle.exportKey("raw", kp.publicKey));
  v = { publicKey: b64u(raw), privateJwk: jwk };
  await env.DB.put("vapid", JSON.stringify(v));
  return v;
}

async function vapidHeader(env, endpoint) {
  const v = await getVapid(env);
  const aud = new URL(endpoint).origin;
  const header = b64u(enc.encode(JSON.stringify({ typ: "JWT", alg: "ES256" })));
  const payload = b64u(enc.encode(JSON.stringify({
    aud, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: env.VAPID_SUBJECT || "mailto:toeic-thuongloc@example.com",
  })));
  const key = await crypto.subtle.importKey("jwk", v.privateJwk, { name: "ECDSA", namedCurve: "P-256" }, false, ["sign"]);
  const sig = await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, key, enc.encode(`${header}.${payload}`));
  return `vapid t=${header}.${payload}.${b64u(sig)}, k=${v.publicKey}`;
}

async function hmac(keyBytes, data) {
  const k = await crypto.subtle.importKey("raw", keyBytes, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return new Uint8Array(await crypto.subtle.sign("HMAC", k, data));
}
async function hkdf(salt, ikm, info, len) {
  const prk = await hmac(salt, ikm);
  const okm = await hmac(prk, concat(info, new Uint8Array([1])));
  return okm.slice(0, len);
}

/** Mã hóa nội dung theo RFC 8291 (aes128gcm). */
export async function encryptPayload(subscription, payloadText) {
  const uaPublic = unb64u(subscription.keys.p256dh);
  const authSecret = unb64u(subscription.keys.auth);
  const asKeys = await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"]);
  const asPublic = new Uint8Array(await crypto.subtle.exportKey("raw", asKeys.publicKey));
  const uaKey = await crypto.subtle.importKey("raw", uaPublic, { name: "ECDH", namedCurve: "P-256" }, false, []);
  const shared = new Uint8Array(await crypto.subtle.deriveBits({ name: "ECDH", public: uaKey }, asKeys.privateKey, 256));

  const keyInfo = concat(enc.encode("WebPush: info\0"), uaPublic, asPublic);
  const ikm = await hkdf(authSecret, shared, keyInfo, 32);
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const cek = await hkdf(salt, ikm, enc.encode("Content-Encoding: aes128gcm\0"), 16);
  const nonce = await hkdf(salt, ikm, enc.encode("Content-Encoding: nonce\0"), 12);

  const plain = concat(enc.encode(payloadText), new Uint8Array([2]));
  const aesKey = await crypto.subtle.importKey("raw", cek, "AES-GCM", false, ["encrypt"]);
  const cipher = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv: nonce }, aesKey, plain));

  const rs = new Uint8Array([0, 0, 16, 0]); // 4096
  return concat(salt, rs, new Uint8Array([asPublic.length]), asPublic, cipher);
}

async function sendPush(env, sub, message) {
  const body = await encryptPayload(sub, JSON.stringify(message));
  const res = await fetch(sub.endpoint, {
    method: "POST",
    headers: {
      Authorization: await vapidHeader(env, sub.endpoint),
      "Content-Encoding": "aes128gcm",
      "Content-Type": "application/octet-stream",
      TTL: "3600",
      Urgency: "high",
    },
    body,
  });
  return res.status;
}

async function pushAll(env, message) {
  const subs = (await env.DB.get("subs", "json")) || [];
  if (!subs.length) return { ok: false, error: "Chưa có thiết bị nào bật thông báo" };
  const results = [];
  const alive = [];
  for (const s of subs) {
    let status = 0;
    try { status = await sendPush(env, s, message); } catch (e) { status = -1; }
    results.push(status);
    if (status !== 404 && status !== 410) alive.push(s);
  }
  if (alive.length !== subs.length) await env.DB.put("subs", JSON.stringify(alive));
  return { ok: results.some((s) => s >= 200 && s < 300), results };
}

/* ----------------------------- Gemini chấm câu ----------------------------- */
const GRADE_SYSTEM = `Bạn là giáo viên tiếng Anh thân thiện, chấm câu cho một người Việt đi làm (trình độ ~TOEIC 400) đang luyện từ vựng.
Nhiệm vụ: chấm câu tiếng Anh người học tự viết với một từ cho trước.
Chỉ trả về JSON đúng mẫu:
{"pass": true/false, "score": 0-10, "usedWordCorrectly": true/false, "corrected": "câu đã sửa lỗi (giữ ý của người học; nếu không lỗi thì chép lại)", "better": "một cách nói tự nhiên hơn, ngắn gọn", "explain": "giải thích ngắn gọn bằng tiếng Việt (tối đa 3 câu), nêu lỗi chính nếu có, giọng khích lệ"}
Quy tắc: pass=true khi câu dùng đúng nghĩa và đúng ngữ pháp từ cần luyện, và câu không có lỗi nghiêm trọng (lỗi nhỏ như thiếu dấu chấm, viết hoa vẫn pass). Câu phải là câu hoàn chỉnh, có nghĩa, ít nhất 5 từ. Không pass nếu chỉ chép lại câu ví dụ.`;

async function grade(env, { word, meaning, sentence, example }) {
  sentence = String(sentence || "").slice(0, 400);
  const user = `Từ cần luyện: "${word}" (nghĩa: ${meaning}).\nCâu ví dụ gốc (người học không được chép y nguyên): "${example || ""}"\nCâu người học viết: "${sentence}"`;
  return gemini(env, GRADE_SYSTEM, user);
}

/** Gọi Gemini, trả về JSON đã parse. Tự thử model khác nếu model không tồn tại. */
async function gemini(env, system, user) {
  if (!env.GEMINI_API_KEY) return { error: "Chưa cài GEMINI_API_KEY trên Worker" };
  const models = [env.GEMINI_MODEL, "gemini-3.5-flash-lite", "gemini-3.8-flash", "gemini-2.5-flash"].filter(Boolean);
  let lastErr = "";
  for (const model of [...new Set(models)]) {
    const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-goog-api-key": env.GEMINI_API_KEY },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: system }] },
        contents: [{ role: "user", parts: [{ text: user }] }],
        generationConfig: { responseMimeType: "application/json" },
      }),
    });
    if (!r.ok) {
      lastErr = `${model}: HTTP ${r.status} ${(await r.text()).slice(0, 200)}`;
      if (r.status === 404 || r.status === 400) continue; // thử model khác
      return { error: lastErr };
    }
    const data = await r.json();
    const text = (data.candidates?.[0]?.content?.parts || []).map((p) => p.text || "").join("");
    try {
      const out = JSON.parse(text.replace(/^```json\s*|```$/g, "").trim());
      return { ...out, model };
    } catch {
      lastErr = "Không đọc được kết quả từ Gemini";
    }
  }
  return { error: lastErr || "Gemini lỗi" };
}

/* ----------------------------- Câu chuyện mỗi ngày ----------------------------- */
const TRENDS = [
  "AI tools at work", "hybrid and remote work", "electric vehicles", "smart factories and sensors",
  "cybersecurity and phishing", "green energy and recycling", "online shopping and fast delivery",
  "work-life balance and health", "a business trip abroad", "a new ERP system rollout",
  "a job interview at a foreign company", "a product launch", "customer complaints and service",
  "team-building and company events", "learning new skills online", "supply chain delays",
];
const STORY_SYSTEM = `You write short, natural, modern English learning material for a Vietnamese office worker (IT at a manufacturing company, TOEIC ~400 aiming for 650).
Use simple B1 English, short sentences, realistic workplace situations. Use ALL target words naturally (inflected forms are fine).
Return ONLY JSON in this exact shape:
{"title": "...", "kind": "dialogue|email|notice", "topic": "...",
 "lines": [{"speaker": "A or B (for email/notice use N)", "name": "first name", "text": "English sentence", "vi": "Vietnamese translation"}],
 "questions": [{"q": "question in English (TOEIC style)", "options": ["", "", "", ""], "answer": 0, "explain": "giải thích ngắn bằng tiếng Việt"}],
 "speakPrompt": {"q": "an open personal question in English using one target word, about the learner's own life or work", "vi": "dịch câu hỏi", "hint": "gợi ý trả lời bằng tiếng Việt, 1 câu"}}
Rules: dialogue = 6-10 lines between A and B; email/notice = 4-7 lines. Exactly 3 questions, answer is the index 0-3, options vary in position. Keep each line under 22 words.`;

async function story(env, { date, kind, words }) {
  const list = (words || []).slice(0, 8);
  const k = `story:${date}:${kind}`;
  const cached = await env.DB.get(k, "json");
  if (cached) return cached;
  let h = 0; for (const ch of String(date)) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  const topic = TRENDS[h % TRENDS.length];
  const user = `Kind: ${kind || "dialogue"}\nTopic (current trend): ${topic}\nTarget words: ${list.map((w) => `${w.w} (${w.vi})`).join("; ")}`;
  const out = await gemini(env, STORY_SYSTEM, user);
  if (!out.error && Array.isArray(out.lines)) {
    await env.DB.put(k, JSON.stringify(out), { expirationTtl: 3 * 86400 });
  }
  return out;
}

const SPEAK_SYSTEM = `Bạn là giáo viên luyện nói tiếng Anh thân thiện cho người Việt đi làm (trình độ ~TOEIC 400).
Người học đã TRẢ LỜI BẰNG GIỌNG NÓI; văn bản dưới đây do máy nhận giọng chép lại nên có thể thiếu dấu câu hoặc sai vài từ do phát âm.
Chỉ trả về JSON: {"score": 0-10, "pass": true/false, "corrected": "câu trả lời đã sửa, giữ ý người học", "better": "một câu trả lời mẫu tự nhiên, ngắn (2-3 câu) để người học nói theo", "feedback": "nhận xét bằng tiếng Việt, tối đa 3 câu: khen 1 điểm tốt, chỉ 1-2 lỗi chính (ngữ pháp/từ có thể bị phát âm sai), giọng khích lệ"}
pass=true nếu câu trả lời liên quan câu hỏi và có ít nhất 6 từ.`;

async function speakFeedback(env, { question, transcript, words }) {
  const user = `Câu hỏi: "${question}"\nTừ nên dùng: ${(words || []).join(", ")}\nNgười học nói: "${String(transcript || "").slice(0, 600)}"`;
  return gemini(env, SPEAK_SYSTEM, user);
}
