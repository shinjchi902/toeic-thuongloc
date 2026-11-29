"""Gộp các file từ vựng thành web/data/words.json, xếp theo ngày (mỗi ngày 9 TOEIC + 3 IT + 3 giao tiếp)."""
import json, re, sys, pathlib

ROOT = pathlib.Path(__file__).parent
SRC = ROOT / "words"
# Trong repo: index.html nằm ở thư mục gốc → ghi vào data/words.json
OUT = (ROOT.parent / "data" / "words.json") if (ROOT.parent / "index.html").exists() else (ROOT.parent / "web" / "data" / "words.json")

def load(prefix, topic):
    rows = []
    for f in sorted(SRC.glob(prefix + "*.txt")):
        for ln, line in enumerate(f.read_text(encoding="utf-8").splitlines(), 1):
            line = line.strip()
            if not line or line.startswith("#"):
                continue
            p = line.split("|")
            if len(p) != 6:
                sys.exit(f"{f.name}:{ln} sai số cột: {line}")
            w, ipa, pos, vi, ex, exvi = [x.strip() for x in p]
            rows.append(dict(w=w, ipa=ipa, pos=pos, vi=vi, ex=ex, exvi=exvi, t=topic))
    return rows

def find_hit(word, ex):
    """Tìm đoạn trong câu ví dụ ứng với từ (cho bài điền từ). Chấp nhận biến thể -s/-ed/-ing..."""
    toks = re.findall(r"[A-Za-zéÉ'-]+", word)
    toks = [t for t in toks if t.lower() not in ("someone", "something")]
    if not toks:
        return None
    parts = []
    for t in toks:
        stem = t[:-1] if len(t) > 4 and t[-1] in "eyE" else t
        parts.append(re.escape(stem) + r"[A-Za-z'-]*")
    pat = r"\b" + r"\W+(?:\w+\W+)?".join(parts)
    m = re.search(pat, ex, re.I)
    return m.group(0) if m else None

def main():
    toeic, it, talk = load("toeic", "toeic"), load("it", "it"), load("talk", "talk")
    seen, bad = set(), []
    def dedupe(rows):
        out = []
        for r in rows:
            k = r["w"].lower()
            if k in seen:
                print("trùng, bỏ:", r["w"]); continue
            seen.add(k)
            r["hit"] = find_hit(r["w"], r["ex"])
            if not r["hit"]:
                bad.append(r["w"])
            out.append(r)
        return out
    toeic, it, talk = dedupe(toeic), dedupe(it), dedupe(talk)
    days = []
    ti = ii = ki = 0
    while ti < len(toeic) or ii < len(it) or ki < len(talk):
        day = toeic[ti:ti+9] + it[ii:ii+3] + talk[ki:ki+3]
        ti, ii, ki = ti+9, ii+3, ki+3
        # bù cho đủ 15 nếu một nhóm đã hết
        for pool, idx_name in ((toeic, "ti"), (it, "ii"), (talk, "ki")):
            while len(day) < 15:
                idx = {"ti": ti, "ii": ii, "ki": ki}[idx_name]
                if idx >= len(pool): break
                day.append(pool[idx])
                if idx_name == "ti": ti += 1
                elif idx_name == "ii": ii += 1
                else: ki += 1
        if day:
            days.append(day)
    words = []
    for d, day in enumerate(days, 1):
        for r in day:
            r["id"] = len(words) + 1
            r["day"] = d
            words.append(r)
    OUT.parent.mkdir(parents=True, exist_ok=True)
    OUT.write_text(json.dumps(words, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    print(f"TOEIC {len(toeic)} | IT {len(it)} | Giao tiếp {len(talk)} | Tổng {len(words)} từ | {len(days)} ngày")
    print("Không tìm được từ trong câu ví dụ:", bad)

main()
