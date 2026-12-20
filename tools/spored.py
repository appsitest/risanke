#!/usr/bin/env python3
"""Prebere javni TV spored RTV SLO (TV SLO 1 in 2) za danes in jutri ter v spored.json zapiše risanke.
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

KIDS = re.compile(r"nick|cartoon|minimax|jim|duck|baby|disney|boomer|kid|junior|otro|teen", re.I)

def siol_probe():
    """Začasno: izpiše otroške kanale na tv-spored.siol.net in kos sporeda enega, da vidimo zgradbo."""
    req = urllib.request.Request("https://tv-spored.siol.net/", headers={"User-Agent": "Mozilla/5.0 (risanke spored)"})
    home = urllib.request.urlopen(req, timeout=30).read().decode("utf-8", "replace")
    slugs = sorted(set(re.findall(r'/kanal/([A-Za-z0-9_-]+)', home)))
    print("SIOL kanali:", slugs, file=sys.stderr)
    kids = [k for k in slugs if KIDS.search(k)] + ["nickelodeon", "nick", "nickjr", "nickjunior", "cartoonnetwork", "cartoon", "cartoonito", "minimax", "jimjam", "ducktv", "babytv", "disneychannel", "disney", "disneyjunior", "boomerang", "kika", "rtl-kockica", "kockica", "pikaboo"]
    print("SIOL otroški:", kids, file=sys.stderr)
    day = datetime.now(TZ).date()
    for k in kids:
        req = urllib.request.Request(f"https://tv-spored.siol.net/kanal/{k}/datum/{day:%Y%m%d}", headers={"User-Agent": "Mozilla/5.0 (risanke spored)"})
        try:
            p = urllib.request.urlopen(req, timeout=30).read().decode("utf-8", "replace")
        except Exception as e:
            print(f"SIOL {k}: napaka {e}", file=sys.stderr); continue
        n = len(re.findall(rf"/kanal/{re.escape(k)}/oddaja/", p))
        print(f"SIOL {k}: {len(p)} B, povezav na oddaje {n}, prazno={'ni sporeda' in p}", file=sys.stderr)
    for k in kids:
        req = urllib.request.Request(f"https://tv-spored.siol.net/kanal/{k}/datum/{day:%Y%m%d}", headers={"User-Agent": "Mozilla/5.0 (risanke spored)"})
        try:
            p = urllib.request.urlopen(req, timeout=30).read().decode("utf-8", "replace")
        except Exception:
            continue
        i = p.find(f"/kanal/{k}/oddaja/")
        if i >= 0:
            print(f"SIOL vzorec {k}:", p[max(0, i - 1500):i + 2500].replace("\n", " "), file=sys.stderr)
            break

def main():
    try:
        siol_probe()
    except Exception as e:
        print("SIOL probe napaka", e, file=sys.stderr)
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
