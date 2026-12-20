#!/usr/bin/env python3
"""Prebere javni TV spored RTV SLO (TV SLO 1 in 2) in Kanala OTO (tv-spored.siol.net) za danes in jutri ter v spored.json zapiše risanke.
Teče v GitHub Actions (.github/workflows/spored.yml)."""
import html, json, re, sys, urllib.request
from datetime import datetime, timedelta
from zoneinfo import ZoneInfo

TZ = ZoneInfo("Europe/Ljubljana")
CH = {"tvs1": "TV SLO 1", "tvs2": "TV SLO 2"}
ITEM = re.compile(r"addToCalendar\.ics\(\{title: '((?:[^'\\]|\\.)*)',start: new Date\('(\d{4}-\d\d-\d\d \d\d:\d\d:\d\d)'.*?description: '((?:[^'\\]|\\.)*)'\}\)", re.S)
CARTOON = re.compile(r"risank|risan[ia] (film|serija)|animiran", re.I)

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

OTO_A = re.compile(r'<a[^>]+href="/kanal/oto/oddaja/[^"/]+/(\d+)/datum/(\d{8})"[^>]*>(.*?)</a>', re.S)
TIME = re.compile(r"\b([01]?\d|2[0-3])[:.]([0-5]\d)\b")

def text(h):
    return re.sub(r"\s+", " ", html.unescape(re.sub(r"<[^>]+>", " ", h))).strip()

def parse_oto(page, day):
    """Kanal OTO je otroški program: vse oddaje štejemo za risanke. Ura je v povezavi ali tik pred njo."""
    seen, rows, prev = set(), [], None
    base = datetime.combine(day, datetime.min.time(), TZ)
    for m in OTO_A.finditer(page):
        pid, inner = m.group(1), m.group(3)
        if pid in seen:
            continue
        tm = TIME.search(text(inner)) or (TIME.findall(text(page[max(0, m.start() - 400):m.start()])) or [None])[-1]
        if tm is None:
            continue
        h, mi = (int(tm.group(1)), int(tm.group(2))) if hasattr(tm, "group") else (int(tm[0]), int(tm[1]))
        title = TIME.sub("", text(inner), count=1).strip(" -–|")
        if not title:
            continue
        seen.add(pid)
        st = base + timedelta(hours=h, minutes=mi)
        if prev and st < prev - timedelta(hours=3):
            st += timedelta(days=1)  # oddaje po polnoči
        prev = st
        rows.append((st, title))
    out = []
    for i, (st, t) in enumerate(rows):
        end = rows[i + 1][0] if i + 1 < len(rows) else st + timedelta(minutes=15)
        name = t.split(":")[0].split(",")[0].strip()
        ep = re.sub(r",?\s*(risanka|risana serija|animirana serija)\b.*$", "", t[len(name):].lstrip(":, "), flags=re.I).strip(" ,")
        out.append({"ch": "Kanal OTO", "start": st.isoformat(), "end": end.isoformat(), "name": name, "ep": ep, "title": t, "desc": ""})
    return out

def fetch_oto(day):
    req = urllib.request.Request(f"https://tv-spored.siol.net/kanal/oto/datum/{day:%Y%m%d}", headers={"User-Agent": "Mozilla/5.0 (risanke spored)"})
    return urllib.request.urlopen(req, timeout=30).read().decode("utf-8", "replace")

def main():
    now = datetime.now(TZ)
    items, ok = [], 0
    for d in (now.date(), now.date() + timedelta(days=1)):
        for ch in CH:
            try:
                items += parse(fetch(ch, d.isoformat()), ch); ok += 1
            except Exception as e:
                print("napaka", ch, d, e, file=sys.stderr)
        try:
            page = fetch_oto(d); o = parse_oto(page, d); items += o; ok += 1
            print("OTO", d, len(o), "oddaj")
            if not o:  # diagnostika za dnevnik, ko se zgradba strani spremeni
                hr = sorted(set(re.findall(r'href="([^"]*oto[^"]*)"', page)))
                print("OTO diag: povezave", len(hr), hr[:25], file=sys.stderr)
                for pat in (r"risank", r"Pepa|Smrk|Tačke|Maša", r"\b[0-2]\d:[0-5]\d\b", r"startTime|\"start\"|zacetek|__NEXT_DATA__|application/ld\+json|api[./]"):
                    m = re.search(pat, page)
                    i = m.start() if m else -1
                    print("OTO diag:", pat, "pri", i, file=sys.stderr)
                    if i >= 0:
                        print(page[max(0, i - 700):i + 900].replace("\n", " "), file=sys.stderr)
        except Exception as e:
            print("napaka OTO", d, e, file=sys.stderr)
    if not ok:
        sys.exit("spored ni dosegljiv")
    items.sort(key=lambda x: x["start"])
    json.dump({"source": "https://www.rtvslo.si/tv/spored", "sourceOto": "https://tv-spored.siol.net/kanal/oto", "date": now.date().isoformat(), "items": items},
              open("spored.json", "w", encoding="utf-8"), ensure_ascii=False, indent=1)
    print(len(items), "risank v sporedu")

if __name__ == "__main__":
    main()
