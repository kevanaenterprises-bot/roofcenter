"""Checks for level2.py and closeup.py with a made-up radar file (no download). Run: python3 hail-service/test_closeup.py"""
import bz2
import io
import math
import os
import struct
import sys
import unittest
import zlib
from datetime import datetime, timezone

import numpy as np

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import closeup  # noqa: E402
import level2  # noqa: E402

SITE = (35.3334, -97.2778)   # Oklahoma City (KTLX)


def radial(az, elev_num, status, ref_dbz, gates=400, first=2125, gap=250):
    """One message-31 radial (with its CTM and message headers): a volume block, then REF with every gate at ref_dbz(g)."""
    raw = np.array([0 if ref_dbz(g) is None else max(2, min(255, round(ref_dbz(g) * 2 + 66))) for g in range(gates)], dtype=np.uint8)
    vol = b"RVOL" + struct.pack(">HBB", 44, 1, 0) + struct.pack(">ff", *SITE) + b"\0" * 24
    ref = b"DREF" + struct.pack(">I", 0) + struct.pack(">Hhhhh", gates, first, gap, 0, 0) + struct.pack(">BB", 0, 8) + struct.pack(">ff", 2.0, 66.0) + raw.tobytes()
    head_len = 32 + 4 * 2
    hdr = (b"KTLX" + struct.pack(">IHHf", 0, 1, 1, az) + struct.pack(">BBHBBBBf", 0, 0, 0, 1, status, elev_num, 0, 0.5)
           + struct.pack(">BBH", 0, 0, 2) + struct.pack(">II", head_len, head_len + len(vol)))
    body = hdr + vol + ref
    msg = struct.pack(">HBBHHIHH", (16 + len(body)) // 2 + (16 + len(body)) % 2, 0, 31, 0, 0, 0, 1, 1) + body
    if len(msg) % 2:
        msg += b"\0"
    return b"\0" * 12 + msg


def volume(ref_dbz, compressed=True):
    """A file with a metadata record, the lowest tilt (720 radials, 0.5° apart) and the start of the next tilt."""
    meta = b"\0" * 12 + struct.pack(">HBB", 1208, 0, 15) + b"\0" * (2432 - 16)
    tilt1 = [radial((k + 0.5) * 0.5, 1, 0 if k else 1, lambda g, k=k: ref_dbz(k * 0.5, g)) for k in range(720)]
    tilt1[-1] = radial(719.5 * 0.5, 1, 2, lambda g: ref_dbz(359.75, g))
    tilt2 = [radial(0.25, 2, 0, lambda g: 70.0)]   # must not be read into the first tilt
    if not compressed:
        return b"AR2V0006.000" + b"\0" * 12 + meta + b"".join(tilt1 + tilt2)
    recs = [meta] + [b"".join(tilt1[i:i + 120]) for i in range(0, 720, 120)] + [b"".join(tilt2)]
    out = b"AR2V0006.000" + b"\0" * 12
    for r in recs:
        c = bz2.compress(r)
        out += struct.pack(">i", len(c)) + c
    return out


def north_storm(az, g):
    """60 dBZ from 20 to 25 km out, straight north of the radar; light rain (20 dBZ) everywhere else to 50 km, then nothing."""
    rng = 2125 + g * 250
    if (az < 5 or az > 355) and 20000 <= rng <= 25000:
        return 60.0
    return 20.0 if rng < 50000 else None   # None: below threshold


class Level2(unittest.TestCase):
    def check(self, data):
        s = level2.read_sweep(io.BytesIO(data))
        self.assertEqual(s.values.shape, (720, 400))
        self.assertAlmostEqual(s.lat, SITE[0], places=3)
        self.assertEqual((s.first_m, s.gap_m), (2125.0, 250.0))
        north = int(np.argmin(np.abs(((s.az + 180) % 360) - 180)))
        self.assertEqual(s.values[north, int((22500 - 2125) / 250)], 60.0)
        self.assertEqual(s.values[north, 10], 20.0)
        self.assertTrue(np.isnan(s.values[north, 399]))        # below threshold → nothing
        self.assertFalse((s.values == 70.0).any())             # the next tilt wasn't read in

    def test_bzip2_records(self):
        self.check(volume(north_storm))

    def test_uncompressed_older_files(self):
        self.check(volume(north_storm, compressed=False))

    def test_stops_after_the_first_tilt(self):
        data = volume(north_storm)
        f = io.BytesIO(data + b"garbage that would fail to decompress" * 1000)
        level2.read_sweep(f)
        self.assertLess(f.tell(), len(data))

    def test_not_a_radar_file(self):
        with self.assertRaises(ValueError):
            level2.read_sweep(io.BytesIO(b"<Error>NoSuchKey</Error>" + b"\0" * 100))


def tile_at(lat, lon, z):
    n = 2 ** z
    return int((lon + 180) / 360 * n), int((1 - math.log(math.tan(math.radians(lat)) + 1 / math.cos(math.radians(lat))) / math.pi) / 2 * n)


def read_png(data):
    """→ palette indexes [rows, cols] of one of our PNGs."""
    assert data[:8] == b"\x89PNG\r\n\x1a\n"
    pos, idat, w, h = 8, b"", 0, 0
    while pos < len(data):
        n, kind = struct.unpack(">I4s", data[pos:pos + 8])
        body = data[pos + 8:pos + 8 + n]
        if kind == b"IHDR":
            w, h = struct.unpack(">II", body[:8])
        elif kind == b"IDAT":
            idat += body
        pos += 12 + n
    rows = np.frombuffer(zlib.decompress(idat), np.uint8).reshape(h, w + 1)
    assert (rows[:, 0] == 0).all()
    return rows[:, 1:]


class Tiles(unittest.TestCase):
    def setUp(self):
        self.sweep = level2.read_sweep(io.BytesIO(volume(north_storm)))
        listing = ("<ListBucketResult><Key>2024/05/23/KTLX/KTLX20240523_000414_V06</Key><Key>2024/05/23/KTLX/KTLX20240523_000833_V06</Key>"
                   "<Key>2024/05/23/KTLX/KTLX20240523_000833_V06_MDM</Key></ListBucketResult>")
        self.asked = []
        self.c = closeup.Closeup(lambda url: listing, sweep_from_url=lambda url: (self.asked.append(url), self.sweep)[1])

    def test_picks_the_nearest_scan(self):
        at = lambda hm: datetime(2024, 5, 23, int(hm[:2]), int(hm[2:]), tzinfo=timezone.utc)
        self.assertTrue(self.c.pick("KTLX", at("0004")).endswith("_000414_V06"))
        self.assertTrue(self.c.pick("KTLX", at("0007")).endswith("_000833_V06"))
        self.assertIsNone(self.c.pick("KTLX", at("0030")))

    def test_storm_lands_north_of_the_radar(self):
        lat = SITE[0] + 22.5 / 111.2           # 22.5 km north: inside the 60 dBZ ring
        x, y = tile_at(lat, SITE[1], 13)
        when = datetime(2024, 5, 23, 0, 4, tzinfo=timezone.utc)
        img = read_png(self.c.tile("TLX", when, 13, x, y))
        self.assertEqual(img.shape, (256, 256))
        self.assertIn(closeup.dbz_index(np.array([60.0]))[0], img)
        # a tile 22.5 km south of the radar has only the light rain
        x2, y2 = tile_at(SITE[0] - 22.5 / 111.2, SITE[1], 13)
        south = read_png(self.c.tile("TLX", when, 13, x2, y2))
        self.assertEqual(set(np.unique(south)) - {0}, {closeup.dbz_index(np.array([20.0]))[0]})
        self.assertEqual(len(self.asked), 1)    # one download for both tiles
        self.assertTrue(self.asked[0].endswith("/2024/05/23/KTLX/KTLX20240523_000414_V06"))

    def test_beyond_range_is_empty(self):
        x, y = tile_at(SITE[0] + 3, SITE[1], 12)   # ~330 km north, past the 102 km sweep
        self.assertEqual(self.c.tile("TLX", datetime(2024, 5, 23, 0, 4, tzinfo=timezone.utc), 12, x, y), closeup.EMPTY)

    def test_no_scan_near_the_time(self):
        with self.assertRaises(closeup.Fail) as e:
            self.c.tile("TLX", datetime(2024, 5, 23, 3, 0, tzinfo=timezone.utc), 13, 1, 1)
        self.assertEqual(e.exception.code, 404)

    def test_radar_names(self):
        self.assertEqual([closeup.icao(r) for r in ("TLX", "AKQ", "ABC", "HKI", "JUA", "KIWA")], ["KTLX", "KAKQ", "PABC", "PHKI", "TJUA", "KIWA"])

    def test_colors(self):
        self.assertEqual(list(closeup.dbz_index(np.array([np.nan, 4.9, 5.0, 64.9, 65.0, 99.0]))), [0, 0, 1, 12, 13, 15])


if __name__ == "__main__":
    unittest.main()
