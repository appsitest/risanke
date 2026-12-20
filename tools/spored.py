#!/usr/bin/env python3
"""Prebere javni TV spored RTV SLO (TV SLO 1 in 2) za danes in jutri ter v spored.json zapiše risanke.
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
    items.sort(key=lambda x: x["start"])
    json.dump({"source": "https://www.rtvslo.si/tv/spored", "date": now.date().isoformat(), "items": items},
              open("spored.json", "w", encoding="utf-8"), ensure_ascii=False, indent=1)
    print(len(items), "risank v sporedu")

if __name__ == "__main__":
    main()
