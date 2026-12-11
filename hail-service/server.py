"""Hail swath service for Dent Center: NOAA radar hail estimates → color-banded GeoJSON for the canvass map.

Runs as its own Railway service next to the app (like ocr-service/) and is reached over Railway's private network
(for example http://hail.railway.internal:8080) — it needs no public domain. HAIL_TOKEN, when set, must be sent as
"Authorization: Bearer <token>".

  GET /swath?end=2026-10-22T12:00:00Z&bbox=33.0,-112.5,34.0,-111.5   (south, west, north, east)
      → 200 GeoJSON FeatureCollection (one feature per hail-size band) plus "file", "valid", "max_in"
      → 404 NOAA has no file near that time · 400 bad request · 502 NOAA download or read failed
  GET /mesh?at=2026-10-21T22:30:00Z,2026-10-21T22:34:00Z&bbox=33.0,-112.5,34.0,-111.5   (up to 8 times)
      → 200 {"frames": [{at, file, valid, max_in, features: [hail-size bands]} or {at, error}]}
        the hail the radar network sees at that moment (NOAA MRMS "MESH_00.50", every 2 minutes), for playing a storm
        back frame by frame; each time gets the newest file at or before it, at most 4 minutes old
  GET /timeline?start=2026-10-21T12:00:00Z&end=2026-10-22T12:00:00Z&bbox=33.5,-112.5,34.0,-112.0   (box up to 1°)
      → 200 {top, left, dlat, dlon, rows, cols, size: [hail, hundredths of an inch, row by row], at: [minutes after
        start when that spot had its biggest hail, or -1], max_in, hail_hours}
        for "how big was the hail at this house, and when": the hours with any hail in the box are found from NOAA's
        hourly maximum (MESH_Max_60min), then only those hours' 2-minute files are read
  GET /radar-tile?radar=TLX&t=202405230004&z=13&x=1867&y=3239
      → 200 PNG, a 256-pixel map tile of the radar's own lowest scan (NEXRAD Level II, closeup.py), for the sharp
        close-up in the storm replay · 404 no scan within 6 minutes of t · 400 bad request · 502 archive failed
  GET /health → 200 "ok"

Data: NOAA MRMS "MESH_Max_1440min" — the biggest hail the radar network estimated at each ~1 km spot over the 24 hours
before the file's time — from NOAA's free public archive on AWS (no account or key; archived since October 2020).
The app asks for the file ending at 5 a.m. local time the morning after the storm day, so the whole afternoon and
evening is inside the window.

The file covers the whole country; only the asked-for box is turned into shapes (swath.py). Downloaded files are kept
on disk for a while, so looking at another part of the same storm doesn't download it again.
"""
import gzip
import json
import os
import re
import socket
import tempfile
import threading
import time
import urllib.parse
import urllib.request
from datetime import datetime, timedelta, timezone
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

import numpy as np

import closeup
import swath

PORT = int(os.environ.get("PORT", "8080"))
TOKEN = os.environ.get("HAIL_TOKEN", "").strip()
BUCKET = os.environ.get("MRMS_BUCKET_URL", "https://noaa-mrms-pds.s3.amazonaws.com").rstrip("/")
PRODUCT = os.environ.get("MRMS_PRODUCT", "MESH_Max_1440min_00.50")
REGION = os.environ.get("MRMS_REGION", "CONUS")
CACHE_DIR = os.environ.get("HAIL_CACHE_DIR", os.path.join(tempfile.gettempdir(), "mrms"))
CACHE_FILES = int(os.environ.get("HAIL_CACHE_FILES", "30"))
MAX_GAP = timedelta(minutes=int(os.environ.get("HAIL_MAX_GAP_MIN", "60")))   # how far before `end` a file may be
MAX_BOX = 6.0                                                                # degrees per side
ONE_AT_A_TIME = threading.Semaphore(1)   # a decoded national grid is ~200 MB; keep memory small
NAME_TIME = re.compile(r"_(\d{8})-(\d{6})\.grib2\.gz$")


class Fail(Exception):
    def __init__(self, code, msg):
        super().__init__(msg)
        self.code = code


def http_get(url, timeout=60):
    req = urllib.request.Request(url, headers={"User-Agent": "DentCenter-hail/1.0"})
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return r.read()


_LISTS = {}   # (product, day) → (fetched at, files); a finished UTC day never changes
_LISTS_LOCK = threading.Lock()


def list_day(day, product=None):
    """Keys of the day's files (UTC date folder), with their times. S3 lists 1000 keys a page; a 2-minute product has 720 a day."""
    product = product or PRODUCT
    key = (product, f"{day:%Y%m%d}")
    finished = datetime.now(timezone.utc).date() > day
    with _LISTS_LOCK:
        hit = _LISTS.get(key)
    if hit and (finished or time.time() - hit[0] < 60):
        return hit[1]
    prefix = f"{REGION}/{product}/{day:%Y%m%d}/"
    out, token = [], None
    while True:
        url = f"{BUCKET}/?list-type=2&prefix={urllib.parse.quote(prefix)}" + (f"&continuation-token={urllib.parse.quote(token)}" if token else "")
        try:
            xml = http_get(url).decode("utf-8", "replace")
        except Exception as e:  # noqa: BLE001
            raise Fail(502, f"Could not list NOAA files ({url}): {e}")
        for k in re.findall(r"<Key>([^<]+)</Key>", xml):
            m = NAME_TIME.search(k)
            if m:
                out.append((datetime.strptime(m.group(1) + m.group(2), "%Y%m%d%H%M%S").replace(tzinfo=timezone.utc), k))
        m = re.search(r"<NextContinuationToken>([^<]+)</NextContinuationToken>", xml)
        if not m or "<IsTruncated>true</IsTruncated>" not in xml:
            break
        token = m.group(1)
    out.sort()
    with _LISTS_LOCK:
        _LISTS[key] = (time.time(), out)
        if len(_LISTS) > 200:
            _LISTS.pop(next(iter(_LISTS)))
    return out


def pick_file(end):
    """The latest file at or before `end` (and not more than MAX_GAP before it)."""
    files = [f for f in list_day(end.date()) if f[0] <= end]
    if not files and end - MAX_GAP < datetime(end.year, end.month, end.day, tzinfo=timezone.utc):
        files = list_day(end.date() - timedelta(days=1))
    files = [f for f in files if f[0] <= end and end - f[0] <= MAX_GAP]
    if not files:
        raise Fail(404, f"NOAA has no hail file for {end:%Y-%m-%d %H:%M} UTC (their archive starts October 2020, and today's isn't finished yet)")
    return files[-1]


def fetch(key):
    """The .grib2 bytes for a key, from the disk cache or NOAA."""
    os.makedirs(CACHE_DIR, exist_ok=True)
    path = os.path.join(CACHE_DIR, os.path.basename(key)[:-3])   # without .gz
    if not os.path.exists(path):
        try:
            raw = gzip.decompress(http_get(f"{BUCKET}/{urllib.parse.quote(key)}", timeout=120))
        except Exception as e:  # noqa: BLE001
            raise Fail(502, f"Could not download {key} from NOAA: {e}")
        tmp = path + ".part"
        with open(tmp, "wb") as f:
            f.write(raw)
        os.replace(tmp, path)
        old = sorted((os.path.getmtime(p), p) for p in (os.path.join(CACHE_DIR, n) for n in os.listdir(CACHE_DIR)) if p.endswith(".grib2"))
        for _, p in old[:-CACHE_FILES]:
            try:
                os.remove(p)
            except OSError:
                pass
    else:
        os.utime(path)
    return path


def read_box(path, s, w, n, e):
    """Hail in inches for the box (first row northernmost), and the grid's north / west cell edges and spacing."""
    import eccodes   # only needed here, so swath.py can be tested without it

    with open(path, "rb") as f:
        gid = eccodes.codes_grib_new_from_file(f)
    if gid is None:
        raise Fail(502, "The NOAA file had no data in it")
    try:
        get = lambda k: eccodes.codes_get(gid, k)
        ni, nj = get("Ni"), get("Nj")
        lat1, lon1 = get("latitudeOfFirstGridPointInDegrees"), get("longitudeOfFirstGridPointInDegrees")
        di, dj = get("iDirectionIncrementInDegrees"), get("jDirectionIncrementInDegrees")
        north_first = not get("jScansPositively")
        vals = eccodes.codes_get_values(gid)
    finally:
        eccodes.codes_release(gid)
    grid = np.asarray(vals, dtype=np.float32).reshape(nj, ni)
    del vals
    if not north_first:
        grid = grid[::-1]
        lat1 = lat1 + (nj - 1) * dj
    if lon1 > 180:
        lon1 -= 360
    top, left = lat1 + dj / 2, lon1 - di / 2   # cell edges
    r0, r1 = max(0, int((top - n) // dj)), min(nj, int(-(-(top - s) // dj)))
    c0, c1 = max(0, int((w - left) // di)), min(ni, int(-(-(e - left) // di)))
    if r0 >= r1 or c0 >= c1:
        raise Fail(400, "That area is outside NOAA's radar grid")
    mm = np.array(grid[r0:r1, c0:c1], dtype=float)
    del grid
    mm[(mm < 0) | (mm > 500)] = 0.0   # -1 / -3 mean no radar coverage; 9999 means missing
    return mm / 25.4, top - r0 * dj, left + c0 * di, dj, di


def swath_for(end, bbox):
    s, w, n, e = bbox
    when, key = pick_file(end)
    with ONE_AT_A_TIME:
        inches, top, left, dlat, dlon = read_box(fetch(key), s, w, n, e)
    out = swath.bands_geojson(inches, top, left, dlat, dlon)
    out.update(file=key, valid=when.strftime("%Y-%m-%dT%H:%M:%SZ"), hours=24, bbox=[s, w, n, e], source="NOAA MRMS MESH (radar estimate)")
    return out


MESH_PRODUCT = os.environ.get("MRMS_MESH_NOW", "MESH_00.50")
MESH_MAX_AGE = timedelta(minutes=4)
MAX_TIMES = 8


def pick_near(at, product):
    """The newest file of `product` at or before `at`, at most MESH_MAX_AGE old (None if there isn't one)."""
    files = [f for f in list_day(at.date(), product) if f[0] <= at]
    if not files and at - MESH_MAX_AGE < datetime(at.year, at.month, at.day, tzinfo=timezone.utc):
        files = [f for f in list_day(at.date() - timedelta(days=1), product) if f[0] <= at]
    files = [f for f in files if at - f[0] <= MESH_MAX_AGE]
    return files[-1] if files else None


def mesh_frames(times, bbox):
    s, w, n, e = bbox
    out = []
    for at in times:
        stamp = at.strftime("%Y-%m-%dT%H:%M:%SZ")
        try:
            hit = pick_near(at, MESH_PRODUCT)
            if not hit:
                out.append({"at": stamp, "error": "no NOAA hail file within 4 minutes of this time"})
                continue
            when, key = hit
            with ONE_AT_A_TIME:
                inches, top, left, dlat, dlon = read_box(fetch(key), s, w, n, e)
            g = swath.bands_geojson(inches, top, left, dlat, dlon)
            out.append({"at": stamp, "file": key, "valid": when.strftime("%Y-%m-%dT%H:%M:%SZ"), "max_in": g.get("max_in"), "features": g["features"]})
        except Fail as f:
            out.append({"at": stamp, "error": str(f)})
    return {"frames": out, "bbox": [s, w, n, e], "source": "NOAA MRMS MESH, 2-minute (radar estimate)"}


HOUR_PRODUCT = os.environ.get("MRMS_MESH_HOUR", "MESH_Max_60min_00.50")
MIN_HAIL = 0.75       # inches; smaller isn't worth a door knock
MAX_TIMELINE_BOX = 1.0


def timeline(start, end, bbox):
    s, w, n, e = bbox
    hail_hours, best, when, geo = [], None, None, None
    # 1. which hours had hail anywhere in the box (the hourly-maximum file at the end of each hour)
    t = start + timedelta(hours=1)
    while t <= end:
        hit = pick_near(t, HOUR_PRODUCT)
        if hit:
            with ONE_AT_A_TIME:
                inches, *g = read_box(fetch(hit[1]), s, w, n, e)
            geo = geo or g
            if inches.max() >= MIN_HAIL:
                hail_hours.append(t - timedelta(hours=1))
        t += timedelta(hours=1)
    # 2. in those hours, every 2-minute file: the biggest hail at each spot, and when
    for h in hail_hours:
        files = [f for f in list_day(h.date(), MESH_PRODUCT) + (list_day((h + timedelta(hours=1)).date(), MESH_PRODUCT) if (h + timedelta(hours=1)).date() != h.date() else [])
                 if h < f[0] <= h + timedelta(hours=1)]
        for ftime, key in files:
            with ONE_AT_A_TIME:
                inches, *g = read_box(fetch(key), s, w, n, e)
            geo = geo or g
            if best is None:
                best = np.zeros_like(inches); when = np.full(inches.shape, -1, dtype=np.int32)
            if inches.shape != best.shape:
                continue
            bigger = inches > best
            best[bigger] = inches[bigger]
            when[bigger] = int((ftime - start).total_seconds() // 60)
    if geo is None:
        raise Fail(404, f"NOAA has no hail files for {start:%Y-%m-%d %H:%M}–{end:%H:%M} UTC")
    top, left, dlat, dlon = geo
    if best is None:   # no hail hours: an empty grid the size of the box
        rows, cols = max(1, round((n - s) / dlat)), max(1, round((e - w) / dlon))
        best, when = np.zeros((rows, cols)), np.full((rows, cols), -1, dtype=np.int32)
    best[best < MIN_HAIL] = 0
    when[best == 0] = -1
    return {"top": top, "left": left, "dlat": dlat, "dlon": dlon, "rows": int(best.shape[0]), "cols": int(best.shape[1]),
            "size": [int(round(x * 100)) for x in best.ravel()], "at": [int(x) for x in when.ravel()],
            "max_in": round(float(best.max()), 2), "hail_hours": [h.strftime("%Y-%m-%dT%H:%M:%SZ") for h in hail_hours],
            "start": start.strftime("%Y-%m-%dT%H:%M:%SZ"), "source": "NOAA MRMS MESH, 2-minute (radar estimate)"}


def parse_timeline(qs):
    def when(k):
        try:
            return datetime.strptime(qs[k][0].replace("Z", "")[:19], "%Y-%m-%dT%H:%M:%S").replace(tzinfo=timezone.utc)
        except Exception:  # noqa: BLE001
            raise Fail(400, f"{k} must look like 2026-10-21T12:00:00Z")
    start, end = when("start"), when("end")
    if not timedelta(hours=1) <= end - start <= timedelta(hours=30):
        raise Fail(400, "start to end must be 1 to 30 hours")
    _, bbox = parse({"end": ["2000-01-01T00:00:00Z"], "bbox": qs.get("bbox", [""])})
    if bbox[2] - bbox[0] > MAX_TIMELINE_BOX or bbox[3] - bbox[1] > MAX_TIMELINE_BOX:
        raise Fail(400, f"bbox must be up to {MAX_TIMELINE_BOX:g}° on a side")
    return start, end, bbox


def parse_mesh(qs):
    try:
        times = [datetime.strptime(t.strip().replace("Z", "")[:19], "%Y-%m-%dT%H:%M:%S").replace(tzinfo=timezone.utc)
                 for t in qs["at"][0].split(",") if t.strip()]
    except Exception:  # noqa: BLE001
        raise Fail(400, "at must be times like 2026-10-21T22:30:00Z, separated by commas")
    if not 1 <= len(times) <= MAX_TIMES:
        raise Fail(400, f"Ask for 1 to {MAX_TIMES} times at once")
    _, bbox = parse({"end": ["2000-01-01T00:00:00Z"], "bbox": qs.get("bbox", [""])})
    return times, bbox


def parse(qs):
    try:
        end = datetime.strptime(qs["end"][0].replace("Z", ""), "%Y-%m-%dT%H:%M:%S").replace(tzinfo=timezone.utc)
    except Exception:  # noqa: BLE001
        raise Fail(400, "end must look like 2026-10-22T12:00:00Z")
    try:
        s, w, n, e = (float(x) for x in qs["bbox"][0].split(","))
    except Exception:  # noqa: BLE001
        raise Fail(400, "bbox must be south,west,north,east")
    if not (-90 <= s < n <= 90 and -180 <= w < e <= 180) or n - s > MAX_BOX or e - w > MAX_BOX:
        raise Fail(400, f"bbox must be a box up to {MAX_BOX:g}° on a side")
    return end, (s, w, n, e)


CLOSEUP = closeup.Closeup(lambda url: http_get(url, timeout=30).decode("utf-8", "replace"))


class Handler(BaseHTTPRequestHandler):
    def _send(self, code, body, ctype="application/json"):
        data = body if isinstance(body, bytes) else (body if isinstance(body, str) else json.dumps(body, separators=(",", ":"))).encode()
        self.send_response(code)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def do_GET(self):
        u = urllib.parse.urlparse(self.path)
        if u.path == "/health":
            return self._send(200, "ok", "text/plain")
        if u.path not in ("/swath", "/mesh", "/timeline", "/radar-tile"):
            return self._send(404, {"error": "not found"})
        if TOKEN and self.headers.get("Authorization", "") != f"Bearer {TOKEN}":
            return self._send(401, {"error": "wrong token"})
        if u.path == "/radar-tile":
            try:
                return self._send(200, CLOSEUP.tile(*closeup.parse_tile(urllib.parse.parse_qs(u.query))), "image/png")
            except closeup.Fail as f:
                return self._send(f.code, {"error": str(f)})
            except Exception as e:  # noqa: BLE001
                return self._send(502, {"error": f"Drawing the close-up failed: {e}"})
        t0 = time.time()
        try:
            qs = urllib.parse.parse_qs(u.query)
            if u.path == "/mesh":
                out = mesh_frames(*parse_mesh(qs))
            elif u.path == "/timeline":
                out = timeline(*parse_timeline(qs))
            else:
                end, bbox = parse(qs)
                out = swath_for(end, bbox)
        except Fail as f:
            return self._send(f.code, {"error": str(f)})
        except Exception as e:  # noqa: BLE001
            return self._send(502, {"error": f"Reading the NOAA file failed: {e}"})
        out["seconds"] = round(time.time() - t0, 1)
        return self._send(200, out)

    def log_message(self, fmt, *args):
        if self.path.startswith("/radar-tile") and len(args) > 1 and str(args[1]) == "200":
            return   # a replay asks for dozens of tiles a frame; log only the failures
        print(f"{self.address_string()} {fmt % args}", flush=True)


class DualStackServer(ThreadingHTTPServer):
    # Railway's private network is IPv6: listen on :: (which also takes IPv4 where the OS allows)
    address_family = socket.AF_INET6

    def server_bind(self):
        try:
            self.socket.setsockopt(socket.IPPROTO_IPV6, socket.IPV6_V6ONLY, 0)
        except OSError:
            pass
        super().server_bind()


if __name__ == "__main__":
    try:
        server = DualStackServer(("::", PORT), Handler)
        print(f"Hail service listening on [::]:{PORT}", flush=True)
    except OSError:  # no IPv6 on this machine
        server = ThreadingHTTPServer(("0.0.0.0", PORT), Handler)
        print(f"Hail service listening on 0.0.0.0:{PORT}", flush=True)
    server.serve_forever()
