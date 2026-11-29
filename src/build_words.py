"""Gộp các file từ vựng thành data/words.json.
- ID và ngày học của từ đã có được GIỮ NGUYÊN (đọc từ ids.lock.json) để không làm hỏng tiến độ học.
- Từ mới được nối thêm vào sau, mỗi ngày 15 từ: ~9 TOEIC + 3 IT + 3 giao tiếp.
Định dạng mỗi dòng: từ|/phiên âm/|loại từ|nghĩa|câu ví dụ|dịch câu|emoji (tùy chọn)
"""
import json, re, sys, pathlib

ROOT = pathlib.Path(__file__).parent
SRC = ROOT / "words"
LOCK = ROOT / "ids.lock.json"
OUT = (ROOT.parent / "data" / "words.json") if (ROOT.parent / "index.html").exists() else (ROOT.parent / "web" / "data" / "words.json")
PER_DAY = {"toeic": 9, "it": 3, "talk": 3}

def load_emoji():
    m = {}
    f = SRC / "emoji.txt"
    if f.exists():
        for line in f.read_text(encoding="utf-8").splitlines():
            if "|" in line and not line.startswith("#"):
                w, e = line.split("|", 1)
                m[w.strip().lower()] = e.strip()
    return m

def load(prefix, topic, emo):
    rows = []
    for f in sorted(SRC.glob(prefix + "*.txt"), key=lambda p: int(re.sub(r"\D", "", p.stem) or 0)):
        for ln, line in enumerate(f.read_text(encoding="utf-8").splitlines(), 1):
            line = line.strip()
            if not line or line.startswith("#"):
                continue
            p = [x.strip() for x in line.split("|")]
            if len(p) not in (6, 7):
                sys.exit(f"{f.name}:{ln} sai số cột: {line}")
            w, ipa, pos, vi, ex, exvi = p[:6]
            e = p[6] if len(p) == 7 else emo.get(w.lower(), "")
            rows.append(dict(w=w, ipa=ipa, pos=pos, vi=vi, ex=ex, exvi=exvi, t=topic, e=e))
    return rows

def find_hit(word, ex):
    toks = re.findall(r"[A-Za-zéÉ'-]+", word)
    toks = [t for t in toks if t.lower() not in ("someone", "something")]
    if not toks:
        return None
    parts = []
    for t in toks:
        stem = t[:-1] if len(t) > 4 and t[-1] in "eyE" else t
        parts.append(re.escape(stem) + r"[A-Za-z'-]*")
    m = re.search(r"\b" + r"\W+(?:\w+\W+)?".join(parts), ex, re.I)
    return m.group(0) if m else None

def main():
    emo = load_emoji()
    groups = {t: load(p, t, emo) for p, t in (("toeic", "toeic"), ("it", "it"), ("talk", "talk"))}
    lock = json.loads(LOCK.read_text(encoding="utf-8")) if LOCK.exists() else {}
    seen, bad, noemo = set(), [], []
    old, new = [], {t: [] for t in groups}
    for t, rows in groups.items():
        for r in rows:
            k = r["w"].lower()
            if k in seen:
                print("trùng, bỏ:", r["w"]); continue
            seen.add(k)
            r["hit"] = find_hit(r["w"], r["ex"])
            if not r["hit"]: bad.append(r["w"])
            if not r["e"]: noemo.append(r["w"])
            if k in lock:
                r["id"], r["day"] = lock[k]["id"], lock[k]["day"]
                old.append(r)
            else:
                new[t].append(r)
    next_id = max([v["id"] for v in lock.values()], default=0) + 1
    day = max([v["day"] for v in lock.values()], default=0) + 1
    pos = {t: 0 for t in new}
    added = []
    while any(pos[t] < len(new[t]) for t in new):
        batch = []
        for t, n in PER_DAY.items():
            batch += new[t][pos[t]:pos[t] + n]; pos[t] += n
        for t in new:  # bù cho đủ 15
            while len(batch) < 15 and pos[t] < len(new[t]):
                batch.append(new[t][pos[t]]); pos[t] += 1
        for r in batch:
            r["id"], r["day"] = next_id, day
            next_id += 1
            added.append(r)
        day += 1
    words = sorted(old + added, key=lambda r: r["id"])
    for r in words:
        lock[r["w"].lower()] = {"id": r["id"], "day": r["day"]}
    LOCK.write_text(json.dumps(lock, ensure_ascii=False, indent=0), encoding="utf-8")
    OUT.parent.mkdir(parents=True, exist_ok=True)
    OUT.write_text(json.dumps(words, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    cnt = {t: sum(1 for w in words if w["t"] == t) for t in groups}
    print(f"Tổng {len(words)} từ ({cnt}) | {max(w['day'] for w in words)} ngày | mới thêm {len(added)}")
    print("Không tìm được từ trong câu ví dụ:", bad)
    print("Thiếu emoji:", len(noemo))
    (ROOT / "missing_emoji.txt").write_text("\n".join(noemo), encoding="utf-8")

main()
