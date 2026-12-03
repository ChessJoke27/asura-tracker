"""
Holt den kompletten Asura-Scans-Katalog und speichert ihn kompakt in data/catalog.json.
Läuft als GitHub Action (siehe .github/workflows/update-catalog.yml), kann aber auch lokal laufen:

    python scripts/update_catalog.py

Pro Serie wird gespeichert:
  s  slug            t  Titel             a  alternative Titel
  c  Cover-URL       u  Pfad auf asurascans.com
  st Status          cc Anzahl Chapter    lc Zeitpunkt letztes Chapter
  n  alle Chapter-Nummern als Bereiche, z. B. [[1, 120], 120.5, [121, 300]]
  r  die neuesten Chapter: [Nummer, veröffentlicht (Unix), Early Access bis (Unix, 0 = keiner), Premium (0/1)]
  k  Änderungskennung (Chapter werden nur neu geholt, wenn sich die ändert)
  f  wann die Chapter-Liste zuletzt komplett geholt wurde (Unix)
"""

import json
import os
import re
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from datetime import datetime, timezone

API = os.environ.get("ASURA_API", "https://api.asurascans.com/api")
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, "data", "catalog.json")
PAGE = 20              # mehr erlaubt die Schnittstelle pro Seite nicht
CH_PAGE = 200          # Chapter pro Abfrage (500 wird abgelehnt)
RECENT = 8             # so viele neueste Chapter mit Zeitstempel
PAUSE = float(os.environ.get("ASURA_PAUSE", "0.35"))
FULL_REFRESH_DAYS = 7  # Chapter-Liste spätestens nach so vielen Tagen komplett neu holen
FULL_REFRESH_MAX = 40  # ... aber höchstens so viele Serien pro Lauf (verteilt die Last)

HEADERS = {
    "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
                  "(KHTML, like Gecko) Chrome/131.0 Safari/537.36",
    "Accept": "application/json, text/plain, */*",
    "Accept-Language": "en-US,en;q=0.9",
    "Origin": "https://asurascans.com",
    "Referer": "https://asurascans.com/",
}


class Blocked(Exception):
    pass


def get(path, params=None, tries=3):
    url = API + path + ("?" + urllib.parse.urlencode(params) if params else "")
    for attempt in range(tries):
        try:
            req = urllib.request.Request(url, headers=HEADERS)
            with urllib.request.urlopen(req, timeout=30) as r:
                data = json.loads(r.read().decode("utf-8"))
            time.sleep(PAUSE)
            return data
        except urllib.error.HTTPError as e:
            if e.code == 404:
                return None
            if e.code in (403, 429, 503) and attempt == tries - 1:
                raise Blocked(f"HTTP {e.code} bei {path}") from None
        except (urllib.error.URLError, TimeoutError, json.JSONDecodeError):
            if attempt == tries - 1:
                raise
        time.sleep(3 * (attempt + 1))
    return None


def ts(iso):
    """ISO-Zeit von Asura (immer UTC, '...Z') -> Unix-Sekunden."""
    if not iso or iso.startswith("0001"):
        return 0
    m = re.match(r"(\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d)", iso)
    return int(datetime.fromisoformat(m.group(1) + "+00:00").timestamp()) if m else 0


def num(x):
    x = float(x)
    return int(x) if x.is_integer() else x


def to_ranges(numbers):
    """[1,2,3,5,5.5,6] -> [[1,3],5,5.5,6]"""
    out = []
    for n in sorted(set(numbers)):
        if isinstance(n, int) and out:
            last = out[-1]
            if isinstance(last, list) and last[1] + 1 == n:
                last[1] = n
                continue
            if isinstance(last, int) and last + 1 == n:
                out[-1] = [last, n]
                continue
        out.append(n)
    return out


def fetch_list():
    series, offset, total = [], 0, None
    while total is None or offset < total:
        page = get("/series", {"limit": PAGE, "offset": offset})
        if not page or not page.get("data"):
            break
        series += page["data"]
        total = (page.get("meta") or {}).get("total") or 0
        offset += PAGE
        if offset > 5000:
            break
    return series


def fetch_chapters(slug):
    chapters, offset = [], 0
    while True:
        page = get(f"/series/{urllib.parse.quote(slug)}/chapters", {"limit": CH_PAGE, "offset": offset})
        data = (page or {}).get("data") or []
        chapters += data
        if len(data) < CH_PAGE:
            return chapters
        offset += CH_PAGE


def change_key(s):
    latest = (s.get("latest_chapters") or [{}])[0]
    return f'{s.get("chapter_count")}|{latest.get("number")}|{s.get("last_chapter_at") or latest.get("published_at")}'


def main():
    old = {}
    if os.path.exists(OUT):
        with open(OUT, encoding="utf-8") as f:
            old = {x["s"]: x for x in json.load(f).get("series", [])}

    now = int(time.time())
    try:
        listing = fetch_list()
    except Blocked as e:
        print(f"::error::Asura blockiert die Abfrage: {e}")
        sys.exit(1)
    if len(listing) < 50:
        print(f"::error::Verdächtig wenige Serien ({len(listing)}) – Katalog bleibt unverändert")
        sys.exit(1)

    out, fetched, full = [], 0, 0
    for s in listing:
        slug = s.get("slug")
        if not slug:
            continue
        prev = old.get(slug, {})
        key = change_key(s)
        stale = now - prev.get("f", 0) > FULL_REFRESH_DAYS * 86400
        need = prev.get("k") != key or "n" not in prev or (stale and full < FULL_REFRESH_MAX)
        entry = {
            "s": slug,
            "t": s.get("title") or slug,
            "a": [a for a in (s.get("alt_titles") or []) if a][:6],
            "c": s.get("cover"),
            "u": s.get("public_url") or f"/comics/{slug}",
            "st": (s.get("status") or "unknown").lower(),
            "cc": s.get("chapter_count"),
            "lc": ts(s.get("last_chapter_at")) or prev.get("lc", 0),
            "k": key,
        }
        if need:
            try:
                chs = fetch_chapters(slug)
            except Blocked as e:
                print(f"::warning::{slug}: {e} – alte Daten bleiben")
                chs = None
            if chs is not None:
                fetched += 1
                if stale and prev.get("k") == key:
                    full += 1
                chs = [c for c in chs if c.get("number") is not None]
                chs.sort(key=lambda c: float(c["number"]), reverse=True)
                entry["n"] = to_ranges([num(c["number"]) for c in chs])
                entry["r"] = [[num(c["number"]), ts(c.get("published_at")), ts(c.get("early_access_until")),
                               1 if c.get("is_premium") else 0] for c in chs[:RECENT]]
                if chs and not entry["lc"]:
                    entry["lc"] = entry["r"][0][1]
                entry["f"] = now
            else:
                entry.update({k: prev[k] for k in ("n", "r", "f") if k in prev})
                entry["k"] = prev.get("k", "")
        else:
            entry.update({k: prev[k] for k in ("n", "r", "f") if k in prev})
        out.append(entry)

    os.makedirs(os.path.dirname(OUT), exist_ok=True)
    result = {"updated": now, "count": len(out), "series": out}
    tmp = OUT + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(result, f, ensure_ascii=False, separators=(",", ":"))
    os.replace(tmp, OUT)
    print(f"{len(out)} Serien, {fetched} Chapter-Listen neu geholt, {os.path.getsize(OUT) // 1024} KB")


if __name__ == "__main__":
    main()
