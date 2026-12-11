"""Sharp close-up radar tiles for the storm replay, drawn from the radar's own Level II scan (level2.py).

  tile(radar, when, z, x, y) → PNG bytes (256 × 256, Web Mercator, the usual {z}/{x}/{y} map tile)

Which file: the archive keeps one file per volume scan, named for the time it started (KTLX20240523_000414_V06). A
replay frame's time is the start of a volume scan too (the Level III picture made from it), so the file whose start is
nearest the frame, within MAX_OFF, is the one.

Drawing: each pixel's center is turned into a distance and direction from the radar, and gets the color of the radar
sample (gate) it falls in — nearest gate, no smoothing, so what shows is exactly what the radar measured. Ground
distance is used for distance along the beam; at the 0.5° tilt the two differ by meters, far less than a 250 m gate.
Colors are the NWS reflectivity scale the replay's key already shows, from 5 dBZ (light rain) up.
"""
import re
import struct
import threading
import time
import urllib.parse
import zlib
from collections import OrderedDict
from datetime import datetime, timedelta, timezone

import numpy as np

import level2

BUCKET = "https://unidata-nexrad-level2.s3.amazonaws.com"
MAX_OFF = timedelta(minutes=6)
NAME = re.compile(r"/([A-Z]{4})(\d{8})_(\d{6})(?:_V\d\d)?(?:\.gz)?$")
TILE = 256
EARTH_KM = 6371.0
MIN_ZOOM, MAX_ZOOM = 8, 18

# The IEM (and the app) name radars by 3 letters; the Level II archive by the 4-letter ICAO id. Most are "K" + the 3;
# Alaska, Hawaii and Guam are "P" + the 3, Puerto Rico "T".
P_SITES = {"ABC", "ACG", "AEC", "AHG", "AIH", "AKC", "APD", "HKI", "HKM", "HMO", "HWA", "GUA"}


def icao(radar):
    radar = radar.upper()
    if len(radar) == 4:
        return radar
    if radar == "JUA":
        return "TJUA"
    return ("P" if radar in P_SITES else "K") + radar


# NWS reflectivity colors, one per 5 dBZ from 5 dBZ (index 1); index 0 is see-through
DBZ_COLORS = ["#04e9e7", "#019ff4", "#0300f4", "#02fd02", "#01c501", "#008e00", "#fdf802", "#e5bc00",
              "#fd9500", "#fd0000", "#d40000", "#bc0000", "#f800fd", "#9854c6", "#fdfdfd"]
PALETTE = [(0, 0, 0)] + [tuple(int(c[i:i + 2], 16) for i in (1, 3, 5)) for c in DBZ_COLORS]


def dbz_index(v):
    """dBZ → palette index (0 = nothing / below 5 dBZ)."""
    idx = np.floor((np.nan_to_num(v, nan=-99.0) - 5.0) / 5.0).astype(np.int32) + 1
    return np.clip(idx, 0, len(DBZ_COLORS)).astype(np.uint8)


def png(index, palette=PALETTE):
    """A paletted PNG (index 0 fully see-through) from a [rows, cols] uint8 array."""
    h, w = index.shape
    chunk = lambda kind, data: struct.pack(">I", len(data)) + kind + data + struct.pack(">I", zlib.crc32(kind + data) & 0xFFFFFFFF)
    raw = np.hstack([np.zeros((h, 1), np.uint8), index.astype(np.uint8)]).tobytes()   # filter byte 0 on each row
    return (b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", w, h, 8, 3, 0, 0, 0))
            + chunk(b"PLTE", bytes(c for rgb in palette for c in rgb))
            + chunk(b"tRNS", bytes([0] + [255] * (len(palette) - 1)))
            + chunk(b"IDAT", zlib.compress(raw, 6)) + chunk(b"IEND", b""))


EMPTY = png(np.zeros((TILE, TILE), np.uint8))


def tile_lonlat(z, x, y):
    """Longitude and latitude (degrees) of each pixel center of a map tile, as [TILE, TILE] arrays."""
    n = 2.0 ** z
    p = (np.arange(TILE) + 0.5) / TILE
    lon = (x + p) / n * 360.0 - 180.0
    lat = np.degrees(np.arctan(np.sinh(np.pi * (1 - 2 * (y + p) / n))))
    return np.broadcast_to(lon[None, :], (TILE, TILE)), np.broadcast_to(lat[:, None], (TILE, TILE))


def range_az(lat0, lon0, lat, lon):
    """Great-circle distance (m) and direction (degrees clockwise from north) from the radar to each point."""
    p0, p, dl = np.radians(lat0), np.radians(lat), np.radians(lon - lon0)
    h = np.sin((p - p0) / 2) ** 2 + np.cos(p0) * np.cos(p) * np.sin(dl / 2) ** 2
    dist = 2 * EARTH_KM * 1000 * np.arcsin(np.sqrt(np.clip(h, 0, 1)))
    az = np.degrees(np.arctan2(np.sin(dl) * np.cos(p), np.cos(p0) * np.sin(p) - np.sin(p0) * np.cos(p) * np.cos(dl))) % 360
    return dist, az


def draw(sweep, z, x, y):
    """The tile's palette indexes from one sweep."""
    lon, lat = tile_lonlat(z, x, y)
    dist, az = range_az(sweep.lat, sweep.lon, lat, lon)
    gate = np.rint((dist - sweep.first_m) / sweep.gap_m).astype(np.int64)
    bins = (az / (360.0 / level2.AZ_BINS)).astype(np.int64) % level2.AZ_BINS
    rows = sweep.lookup[bins]
    ok = (gate >= 0) & (gate < sweep.values.shape[1]) & ~sweep.gap[bins]
    vals = np.full(dist.shape, np.nan, np.float32)
    vals[ok] = sweep.values[rows[ok], gate[ok]]
    return dbz_index(vals)


def tile_reachable(sweep, z, x, y):
    """False when the whole tile is beyond the sweep's range (skip the drawing)."""
    lon, lat = tile_lonlat(z, x, y)
    clat, clon = lat[TILE // 2, TILE // 2], lon[TILE // 2, TILE // 2]
    corners_lat, corners_lon = np.array([lat[0, 0], lat[0, -1], lat[-1, 0], lat[-1, -1]]), np.array([lon[0, 0], lon[0, -1], lon[-1, 0], lon[-1, -1]])
    half_diag = range_az(clat, clon, corners_lat, corners_lon)[0].max()
    center = range_az(sweep.lat, sweep.lon, np.array([clat]), np.array([clon]))[0][0]
    return center - half_diag - 1000 < sweep.range_m


class Fail(Exception):
    def __init__(self, code, msg):
        super().__init__(msg)
        self.code = code


class Closeup:
    """Lists, sweeps and tiles, kept in memory (a finished day's list never changes; a sweep is ~5 MB as float32)."""

    def __init__(self, get_text, sweep_from_url=level2.sweep_from_url, keep_sweeps=16, keep_tiles=4000):
        self.get_text, self.sweep_from_url = get_text, sweep_from_url
        self.lists, self.sweeps, self.tiles = {}, OrderedDict(), OrderedDict()
        self.keep_sweeps, self.keep_tiles = keep_sweeps, keep_tiles
        self.lock = threading.Lock()
        self.flight = {}   # key → Event, so a frame's tiles asked for at once wait on one download

    def list_day(self, site, day):
        key = (site, day.strftime("%Y%m%d"))
        finished = datetime.now(timezone.utc).date() > day
        with self.lock:
            hit = self.lists.get(key)
        if hit and (finished or time.time() - hit[0] < 60):
            return hit[1]
        prefix = f"{day:%Y/%m/%d}/{site}/"
        out, token = [], None
        while True:
            url = f"{BUCKET}/?list-type=2&prefix={urllib.parse.quote(prefix)}" + (f"&continuation-token={urllib.parse.quote(token)}" if token else "")
            try:
                xml = self.get_text(url)
            except Exception as e:  # noqa: BLE001
                raise Fail(502, f"Could not list the radar archive: {e}")
            for k in re.findall(r"<Key>([^<]+)</Key>", xml):
                m = NAME.search(k)
                if m and m.group(1) == site:
                    out.append((datetime.strptime(m.group(2) + m.group(3), "%Y%m%d%H%M%S").replace(tzinfo=timezone.utc), k))
            m = re.search(r"<NextContinuationToken>([^<]+)</NextContinuationToken>", xml)
            if not m or "<IsTruncated>true</IsTruncated>" not in xml:
                break
            token = m.group(1)
        out.sort()
        with self.lock:
            self.lists[key] = (time.time(), out)
            if len(self.lists) > 300:
                self.lists.pop(next(iter(self.lists)))
        return out

    def pick(self, site, when):
        """The archive key of the volume scan that started nearest `when` (within MAX_OFF), or None."""
        files = list(self.list_day(site, when.date()))
        if (when - MAX_OFF).date() != when.date():
            files = self.list_day(site, (when - MAX_OFF).date()) + files
        if (when + MAX_OFF).date() != when.date():
            files = files + self.list_day(site, (when + MAX_OFF).date())
        near = [(abs(t - when), k) for t, k in files if abs(t - when) <= MAX_OFF]
        return min(near)[1] if near else None

    def sweep(self, site, when):
        key = self.pick(site, when)
        if not key:
            raise Fail(404, f"The radar archive has no {site} scan within {MAX_OFF.seconds // 60} minutes of {when:%Y-%m-%d %H:%M} UTC")
        while True:
            with self.lock:
                hit = self.sweeps.get(key)
                if hit is not None:
                    self.sweeps.move_to_end(key)
                    if isinstance(hit, Fail):
                        raise hit
                    return hit
                ev = self.flight.get(key)
                if ev is None:
                    ev = self.flight[key] = threading.Event()
                    mine = True
                else:
                    mine = False
            if not mine:
                ev.wait(120)
                continue
            try:
                try:
                    got = self.sweep_from_url(f"{BUCKET}/{key}")
                except Exception as e:  # noqa: BLE001
                    got = Fail(502, f"Could not read the radar scan {key.rsplit('/', 1)[-1]}: {e}")
                with self.lock:
                    self.sweeps[key] = got
                    while len(self.sweeps) > self.keep_sweeps:
                        self.sweeps.popitem(last=False)
            finally:
                with self.lock:
                    self.flight.pop(key, None)
                ev.set()

    def tile(self, radar, when, z, x, y):
        if not MIN_ZOOM <= z <= MAX_ZOOM or not (0 <= x < 2 ** z and 0 <= y < 2 ** z):
            raise Fail(400, f"Close-up tiles are for zoom {MIN_ZOOM} to {MAX_ZOOM}")
        site = icao(radar)
        tkey = (site, when.strftime("%Y%m%d%H%M"), z, x, y)
        with self.lock:
            hit = self.tiles.get(tkey)
            if hit is not None:
                self.tiles.move_to_end(tkey)
                return hit
        sw = self.sweep(site, when)
        out = png(draw(sw, z, x, y)) if tile_reachable(sw, z, x, y) else EMPTY
        with self.lock:
            self.tiles[tkey] = out
            while len(self.tiles) > self.keep_tiles:
                self.tiles.popitem(last=False)
        return out


def parse_tile(qs):
    try:
        radar = qs["radar"][0].strip().upper()
        when = datetime.strptime(qs["t"][0].strip(), "%Y%m%d%H%M").replace(tzinfo=timezone.utc)
        z, x, y = (int(qs[k][0]) for k in ("z", "x", "y"))
    except Exception:  # noqa: BLE001
        raise Fail(400, "Ask like ?radar=TLX&t=202405230004&z=12&x=1234&y=1600")
    if not re.fullmatch(r"[A-Z0-9]{3,4}", radar):
        raise Fail(400, "Which radar?")
    return radar, when, z, x, y
