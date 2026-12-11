"""Tests for /mesh (frame-by-frame hail): picking the 2-minute file for each frame time, and the per-frame bands.
NOAA is replaced by fakes, so this runs without the network or the GRIB reader."""
import unittest
from datetime import datetime, timezone, timedelta
from unittest import mock

import numpy as np

import server

UTC = timezone.utc
T = datetime(2026, 10, 21, 22, 30, 0, tzinfo=UTC)


def files_every_2_min(day_start, n):
    return [(day_start + timedelta(minutes=2 * k, seconds=40), f"CONUS/MESH_00.50/x/MRMS_MESH_00.50_{(day_start + timedelta(minutes=2 * k, seconds=40)):%Y%m%d-%H%M%S}.grib2.gz") for k in range(n)]


class PickNear(unittest.TestCase):
    def setUp(self):
        self.day = files_every_2_min(datetime(2026, 10, 21, tzinfo=UTC), 720)
        self.prev = files_every_2_min(datetime(2026, 10, 20, tzinfo=UTC), 720)
        server._LISTS.clear()

    def lister(self, day, product=None):
        return self.day if day == datetime(2026, 10, 21).date() else self.prev if day == datetime(2026, 10, 20).date() else []

    def test_newest_at_or_before(self):
        with mock.patch.object(server, "list_day", self.lister):
            when, key = server.pick_near(T, "MESH_00.50")
        self.assertEqual(when, datetime(2026, 10, 21, 22, 28, 40, tzinfo=UTC))
        self.assertIn("20261021-222840", key)

    def test_just_after_midnight_uses_yesterday(self):
        with mock.patch.object(server, "list_day", self.lister):
            when, _ = server.pick_near(datetime(2026, 10, 21, 0, 0, 20, tzinfo=UTC), "MESH_00.50")
        self.assertEqual(when.date(), datetime(2026, 10, 20).date())

    def test_none_when_too_old(self):
        with mock.patch.object(server, "list_day", lambda d, p=None: [(T - timedelta(minutes=10), "k")]):
            self.assertIsNone(server.pick_near(T, "MESH_00.50"))


class MeshFrames(unittest.TestCase):
    def test_bands_per_frame_and_missing_frames(self):
        grid = np.zeros((20, 20)); grid[5:10, 5:10] = 1.2; grid[7, 7] = 2.1   # inches
        picks = {T: (T - timedelta(seconds=80), "CONUS/MESH_00.50/20261021/a.grib2.gz"), T + timedelta(minutes=4): None}
        with mock.patch.object(server, "pick_near", lambda at, p: picks[at]), \
             mock.patch.object(server, "fetch", lambda key: "/tmp/x"), \
             mock.patch.object(server, "read_box", lambda path, s, w, n, e: (grid, 34.0, -112.5, 0.01, 0.01)):
            out = server.mesh_frames([T, T + timedelta(minutes=4)], (33.0, -112.5, 34.0, -111.5))
        a, b = out["frames"]
        self.assertEqual(a["at"], "2026-10-21T22:30:00Z")
        self.assertEqual(a["valid"], "2026-10-21T22:28:40Z")
        self.assertEqual(a["max_in"], 2.1)
        self.assertEqual(sorted(f["properties"]["tier"] for f in a["features"]), [2, 4])
        self.assertIn("error", b)

    def test_parse(self):
        times, bbox = server.parse_mesh({"at": ["2026-10-21T22:30:00Z,2026-10-21T22:34:00Z"], "bbox": ["33,-112.5,34,-111.5"]})
        self.assertEqual(len(times), 2); self.assertEqual(bbox, (33.0, -112.5, 34.0, -111.5))
        with self.assertRaises(server.Fail):
            server.parse_mesh({"at": [",".join(["2026-10-21T22:30:00Z"] * 9)], "bbox": ["33,-112.5,34,-111.5"]})
        with self.assertRaises(server.Fail):
            server.parse_mesh({"at": ["yesterday"], "bbox": ["33,-112.5,34,-111.5"]})


if __name__ == "__main__":
    unittest.main()


class Timeline(unittest.TestCase):
    """Biggest hail at each spot over the storm day, and when — only the hours with hail are read minute by minute."""

    def test_biggest_and_when(self):
        start = datetime(2026, 10, 21, 12, 0, tzinfo=UTC)
        end = start + timedelta(hours=4)
        hours = {start + timedelta(hours=k): k for k in range(1, 5)}           # hourly-max files at each hour's end
        def pick(at, product):
            if product == server.HOUR_PRODUCT:
                return (at, f"hour{hours[at]}")
            return None
        two_min = [(start + timedelta(hours=2, minutes=m), f"m{m}") for m in range(2, 61, 2)]   # 14:02 … 15:00
        grids = {}
        for k in range(1, 5):
            g = np.zeros((4, 4)); grids[f"hour{k}"] = g
        grids["hour3"][1, 1] = 1.6                                               # hail only in the 14:00–15:00 hour
        for when, key in two_min:
            g = np.zeros((4, 4)); m = int(key[1:])
            if m == 20: g[1, 1] = 1.2
            if m == 34: g[1, 1] = 1.6; g[2, 2] = 0.5                              # 0.5" is below the ¾" floor
            grids[key] = g
        reads = []
        def read_box(path, s, w, n, e):
            reads.append(path)
            return grids[path], 34.0, -112.5, 0.01, 0.01
        with mock.patch.object(server, "pick_near", pick), mock.patch.object(server, "fetch", lambda k: k), \
             mock.patch.object(server, "read_box", read_box), \
             mock.patch.object(server, "list_day", lambda d, p=None: two_min if d == start.date() else []):
            out = server.timeline(start, end, (33.96, -112.5, 34.0, -112.46))
        self.assertEqual(out["hail_hours"], ["2026-10-21T14:00:00Z"])
        self.assertEqual(out["max_in"], 1.6)
        i = 1 * out["cols"] + 1
        self.assertEqual(out["size"][i], 160)
        self.assertEqual(out["at"][i], 154)                                       # 14:34 is 154 minutes after 12:00
        j = 2 * out["cols"] + 2
        self.assertEqual((out["size"][j], out["at"][j]), (0, -1))
        self.assertEqual(len([r for r in reads if r.startswith("m")]), 30)        # only the hail hour, minute by minute

    def test_no_hail_day_is_an_empty_grid(self):
        start = datetime(2026, 10, 21, 12, 0, tzinfo=UTC)
        with mock.patch.object(server, "pick_near", lambda at, p: (at, "h") if p == server.HOUR_PRODUCT else None), \
             mock.patch.object(server, "fetch", lambda k: k), \
             mock.patch.object(server, "read_box", lambda *a: (np.zeros((50, 50)), 34.0, -112.5, 0.01, 0.01)):
            out = server.timeline(start, start + timedelta(hours=2), (33.5, -112.5, 34.0, -112.0))
        self.assertEqual(out["max_in"], 0.0); self.assertEqual(out["hail_hours"], []); self.assertTrue(all(x == -1 for x in out["at"]))

    def test_parse_limits(self):
        q = {"start": ["2026-10-21T12:00:00Z"], "end": ["2026-10-22T12:00:00Z"], "bbox": ["33.5,-112.5,34,-112"]}
        self.assertEqual(server.parse_timeline(q)[2], (33.5, -112.5, 34.0, -112.0))
        with self.assertRaises(server.Fail):
            server.parse_timeline({**q, "bbox": ["33,-113,34.5,-112"]})
        with self.assertRaises(server.Fail):
            server.parse_timeline({**q, "end": ["2026-10-25T12:00:00Z"]})
