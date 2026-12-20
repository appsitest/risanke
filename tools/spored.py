#!/usr/bin/env python3
"""Prebere javni TV spored RTV SLO (TV SLO 1 in 2) in otroških kanalov s tv-spored.siol.net za danes in jutri ter v spored.json zapiše risanke.
Teče v GitHub Actions (.github/workflows/spored.yml)."""
import html, json, re, sys, urllib.request
from datetime import datetime, timedelta
from zoneinfo import ZoneInfo

TZ = ZoneInfo("Europe/Ljubljana")
CH = {"tvs1": "TV SLO 1", "tvs2": "TV SLO 2"}
ITEM = re.compile(r"addToCalendar\.ics\(\{title: '((?:[^'\\]|\\.)*)',start: new Date\('(\d{4}-\d\d-\d\d \d\d:\d\d:\d\d)'.*?description: '((?:[^'\\]|\\.)*)'\}\)", re.S)
CARTOON = re.compile(r"risank|risan[ia] (film|serija)|animiran|lutkovn|otroška (oddaja|serija|nanizanka)|otroški (film|program)|za otroke|mladinsk[ai] (serija|nanizanka|film)", re.I)

def fetch(ch, day):
    req = urllib.request.Request(f"https://www.rtvslo.si/tv/spored/{ch}/{day}", headers={"User-Agent": "Mozilla/5.0 (risanke spored)"})
    return urllib.request.urlopen(req, timeout=30).read().decode("utf-8", "replace")

def unesc(s):
    s = html.unescape(re.sub(r"\\(.)", r"\1", s))
    s = re.sub(r"\s*<br\s*/?>\s*", ": ", s, flags=re.I)
    return re.sub(r"<[^>]+>", "", s).strip()

def parse(html, ch):
    seen, rows = set(), []
    for t, st, ds in ITEM.findall(html):
        if st in seen or "item.vsebina" in t:
            continue
        seen.add(st)
        rows.append((datetime.strptime(st, "%Y-%m-%d %H:%M:%S").replace(tzinfo=TZ), unesc(t), unesc(ds)))
    rows.sort()
    out = []
    for i, (st, t, ds) in enumerate(rows):
        if not CARTOON.search(t):
            continue
        end = rows[i + 1][0] if i + 1 < len(rows) else st + timedelta(minutes=10)
        name = t.split(":")[0].split(",")[0].strip()
        ep = t[len(name):].lstrip(":, ").strip()
        ep = re.sub(r",?\s*(risanka|risani film|risana serija|animirana serija|animirani film)\b.*$", "", ep, flags=re.I).strip(" ,")
        out.append({"ch": CH[ch], "start": st.isoformat(), "end": end.isoformat(), "name": name, "ep": ep, "title": t, "desc": ds[:300]})
    return out

# Otroški kanali s sporedom na tv-spored.siol.net (Nickelodeon, Cartoonito, Duck TV in Kanal OTO ga tam nimajo)
SIOL = {"minimax": "Minimax", "jimjam": "JimJam", "babytv": "BabyTV", "cartoon": "Cartoon Network", "boomerang": "Boomerang", "disney": "Disney Channel"}
SIOL_ROW = re.compile(r'<a href="(/kanal/([a-z0-9_-]+)/oddaja/[^"]+/(\d+)/datum/\d{8})"[^>]*>\s*<div[^>]*>\s*(\d{1,2})[.:](\d\d)\s*</div>.*?title="([^"]*)"', re.S)
OPISI = "tools/spored_opisi.json"  # predpomnilnik opisov oddaj s siol.net (ime -> opis), da jih ne beremo vsakič znova

def siol_desc(path):
    req = urllib.request.Request("https://tv-spored.siol.net" + path, headers={"User-Agent": "Mozilla/5.0 (risanke spored)"})
    p = urllib.request.urlopen(req, timeout=30).read().decode("utf-8", "replace")
    for pat in (r'<meta[^>]+property="og:description"[^>]+content="([^"]*)"', r'<meta[^>]+name="description"[^>]+content="([^"]*)"'):
        m = re.search(pat, p)
        if m and len(m.group(1)) > 40:
            return html.unescape(m.group(1)).strip()
    return ""

def fetch_siol(ch, day):
    req = urllib.request.Request(f"https://tv-spored.siol.net/kanal/{ch}/datum/{day:%Y%m%d}", headers={"User-Agent": "Mozilla/5.0 (risanke spored)"})
    return urllib.request.urlopen(req, timeout=30).read().decode("utf-8", "replace")

def parse_siol(page, ch, day, lo, hi):
    seen, rows, prev = set(), [], None
    base = datetime.combine(day, datetime.min.time(), TZ)
    for path, k, pid, h, mi, title in SIOL_ROW.findall(page):
        if k != ch or pid in seen:
            continue
        seen.add(pid)
        st = base + timedelta(hours=int(h), minutes=int(mi))
        if prev and st < prev - timedelta(hours=3):
            st += timedelta(days=1)
        prev = st
        rows.append((st, html.unescape(title), path))
    out = []
    for i, (st, t, path) in enumerate(rows):
        end = rows[i + 1][0] if i + 1 < len(rows) else st + timedelta(minutes=10)
        if end < lo or st > hi:
            continue
        m = re.match(r"(.*?)\s*\((S\d+\s*E\d+|E\d+)\)\s*$", t)
        name = (m.group(1) if m else t).strip()
        out.append({"ch": SIOL[ch], "start": st.isoformat(), "end": end.isoformat(), "name": name, "ep": "", "title": t, "desc": "", "path": path})
    return out

def main():

    now = datetime.now(TZ)
    items, ok = [], 0
    for d in (now.date(), now.date() + timedelta(days=1)):
        for ch in CH:
            try:
                items += parse(fetch(ch, d.isoformat()), ch); ok += 1
            except Exception as e:
                print("napaka", ch, d, e, file=sys.stderr)
    if not ok:
        sys.exit("spored ni dosegljiv")
    # kabelski kanali predvajajo ves dan: shranimo od zdaj do 30 ur naprej
    lo, hi = now - timedelta(hours=1), now + timedelta(hours=30)
    for ch in SIOL:
        n = 0
        for d in (now.date(), now.date() + timedelta(days=1)):
            try:
                o = parse_siol(fetch_siol(ch, d), ch, d, lo, hi); items += o; n += len(o)
            except Exception as e:
                print("napaka", ch, d, e, file=sys.stderr)
        print(SIOL[ch], n, "oddaj")
    # opisi oddaj (enkrat na naslov, shranjeni v predpomnilnik)
    try:
        cache = json.load(open(OPISI, encoding="utf-8"))
    except Exception:
        cache = {}
    new = 0
    for x in items:
        p = x.pop("path", None)
        if p and x["name"] not in cache and new < 150:
            try:
                cache[x["name"]] = siol_desc(p); new += 1
            except Exception as e:
                print("opis napaka", x["name"], e, file=sys.stderr); cache[x["name"]] = ""
        if not x["desc"]:
            x["desc"] = cache.get(x["name"], "")[:300]
    json.dump(cache, open(OPISI, "w", encoding="utf-8"), ensure_ascii=False, indent=1, sort_keys=True)
    print("novih opisov", new)
    seen = set(); items = [x for x in items if (x["ch"], x["start"]) not in seen and not seen.add((x["ch"], x["start"]))]
    items.sort(key=lambda x: x["start"])
    json.dump({"source": "https://www.rtvslo.si/tv/spored", "source2": "https://tv-spored.siol.net", "date": now.date().isoformat(), "items": items},
              open("spored.json", "w", encoding="utf-8"), ensure_ascii=False, separators=(",", ":"))
    print(len(items), "risank v sporedu")

if __name__ == "__main__":
    main()
