#!/usr/bin/env python3
"""Ustvari strani za deljenje (r/<risanka>/ in r/<risanka>/en/) z naslovom in opisom posamezne risanke.

Predogled povezave (Messenger, WhatsApp, Viber …) tako pokaže, katera risanka je bila poslana.
Zaženi po vsaki spremembi data.json:  python3 tools/share_pages.py
"""
import html, json, os, re, shutil, unicodedata

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
BASE = "https://appsitest.github.io/risanke/"
d = json.load(open(os.path.join(ROOT, "data.json"), encoding="utf-8"))


def slug(t):
    s = unicodedata.normalize("NFD", t.lower())
    s = "".join(c for c in s if not unicodedata.combining(c))
    return re.sub(r"[^a-z0-9]+", "-", s).strip("-")


def calm(r):
    v = [x for x in r if x > 0]
    av = sum(v) / len(v)
    m = min(5, max(1, int(5.6 - (av - 1) * 1.4 + 0.5)))
    return m, ("yes" if m >= 4 and r[5] <= 2 else "no" if m <= 2 else "mid")


TXT = {
    "sl": {"site": "Kaj naj gleda otrok", "ages": "{a}–{b} let", "bed": {"yes": "🌙 primerno pred spanjem", "mid": "☀️ raje podnevi", "no": "🚫 ni za pred spanjem"},
           "mood": ["", "zelo živahno", "živahno", "zmerno", "mirno", "zelo mirno"], "open": "Odpri risanko"},
    "en": {"site": "What should my child watch", "ages": "ages {a}–{b}", "bed": {"yes": "🌙 good before bed", "mid": "☀️ better by day", "no": "🚫 not for bedtime"},
           "mood": ["", "very lively", "lively", "moderate", "calm", "very calm"], "open": "Open the cartoon"},
}

out = os.path.join(ROOT, "r")
shutil.rmtree(out, ignore_errors=True)
for c in d["cartoons"]:
    s = slug(c["t"])
    m, bed = calm(c["r"])
    for lg in ("sl", "en"):
        T = TXT[lg]
        L = c.get("en", {}) if lg == "en" else {}
        t = L.get("t") or c["t"]
        desc = L.get("y") or c["y"]
        title = f'{c.get("e", "🎬")} {t} – ' + T["ages"].format(a=c["a"][0], b=c["a"][1]) + f' · {"⭐" * m} {T["mood"][m]}'
        dsc = f'{T["bed"][bed]}. {desc}'
        rel = "../../" if lg == "sl" else "../../../"
        q = "" if lg == "sl" else "?lang=en"
        url = BASE + f"r/{s}/" + ("" if lg == "sl" else "en/")
        target = f"{rel}{q}#r-{s}"
        e = html.escape
        page = f"""<!DOCTYPE html>
<html lang="{lg}"><head><meta charset="utf-8">
<title>{e(t)} – {e(T["site"])}</title>
<meta name="description" content="{e(dsc)}">
<meta property="og:type" content="website">
<meta property="og:site_name" content="{e(T["site"])}">
<meta property="og:title" content="{e(title)}">
<meta property="og:description" content="{e(dsc)}">
<meta property="og:url" content="{url}">
<meta property="og:image" content="{BASE}og.png">
<meta name="twitter:card" content="summary_large_image">
<meta name="robots" content="noindex">
<meta http-equiv="refresh" content="0;url={target}">
<script>location.replace({json.dumps(target)})</script>
</head><body><p><a href="{target}">{e(T["open"])}: {e(t)}</a></p></body></html>
"""
        p = os.path.join(out, s, "" if lg == "sl" else "en")
        os.makedirs(p, exist_ok=True)
        open(os.path.join(p, "index.html"), "w", encoding="utf-8").write(page)
print("share pages:", len(d["cartoons"]))
