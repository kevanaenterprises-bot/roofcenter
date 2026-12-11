"""Checks for swath.py with made-up storms (no NOAA file needed). Run: python3 hail-service/test_swath.py"""
import json
import os
import sys

import numpy as np

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import swath  # noqa: E402


def ring_area(ring):
    return abs(swath.signed_area([tuple(p) for p in ring[:-1]]))


def band_area(feature):
    # outer minus holes, in degrees² — with smooth=0 and 1° cells this equals the number of cells
    return sum(ring_area(p[0]) - sum(ring_area(h) for h in p[1:]) for p in feature["geometry"]["coordinates"])


def storm(h=60, w=90):
    yy, xx = np.mgrid[0:h, 0:w]
    # an elongated storm path running southwest → northeast, biggest hail in the middle
    u, v = (xx - 45) * 0.8 + (yy - 30) * 0.6, -(xx - 45) * 0.6 + (yy - 30) * 0.8
    return 2.6 * np.exp(-(u / 30) ** 2 - (v / 16) ** 2)


def test_areas_match_cells():
    g = storm()
    out = swath.bands_geojson(g, top=40, left=-120, dlat=1, dlon=1, smooth=0)
    assert [f["properties"]["tier"] for f in out["features"]] == [1, 2, 3, 4]
    for f in out["features"]:
        p = f["properties"]
        cells = int(((g >= p["min"]) & (g < (p["max"] or 99))).sum())
        assert abs(band_area(f) - cells) < 1e-6, (p["tier"], band_area(f), cells)
    assert out["max_in"] == round(float(g.max()), 2)


def test_bands_have_holes_for_the_core():
    out = swath.bands_geojson(storm(), top=40, left=-120, dlat=1, dlon=1, smooth=0)
    t1 = out["features"][0]
    assert any(len(p) > 1 for p in t1["geometry"]["coordinates"]), "the yellow band should have a hole where orange sits"


def test_corner_touching_cells_stay_separate():
    g = np.zeros((4, 4))
    g[1, 1] = g[2, 2] = 1.2
    out = swath.bands_geojson(g, top=0, left=0, dlat=1, dlon=1, smooth=0)
    polys = out["features"][0]["geometry"]["coordinates"]
    assert len(polys) == 2 and all(len(p[0]) == 5 for p in polys)


def test_ring_inside_ring():
    # tier-1 donut, tier-2 donut inside its hole, tier-1 island inside that hole
    g = np.zeros((9, 9))
    g[1:8, 1:8] = 0.8
    g[2:7, 2:7] = 1.2
    g[3:6, 3:6] = 0.0
    g[4, 4] = 0.8
    out = swath.bands_geojson(g, top=0, left=0, dlat=1, dlon=1, smooth=0)
    t1, t2 = out["features"]
    assert abs(band_area(t1) - 25) < 1e-6 and abs(band_area(t2) - 16) < 1e-6
    assert sorted(len(p) for p in t1["geometry"]["coordinates"]) == [1, 2]


def test_geojson_shape_and_smoothing():
    g = storm()
    out = swath.bands_geojson(g, top=34.0, left=-112.5, dlat=0.01, dlon=0.01)
    json.dumps(out)
    for f in out["features"]:
        for poly in f["geometry"]["coordinates"]:
            outer = poly[0]
            assert outer[0] == outer[-1]
            # GeoJSON wants outer rings counter-clockwise (lon/lat with north up)
            assert swath.signed_area([(x, y) for x, y in outer[:-1]]) > 0
            for x, y in outer:
                assert -112.5 <= x <= -111.6 and 33.4 <= y <= 34.0
        # smoothed area stays close to the cell count (corner cutting trims a little)
        p = f["properties"]
        cells = int(((g >= p["min"]) & (g < (p["max"] or 99))).sum()) * 1e-4
        assert abs(band_area(f) - cells) / cells < 0.08, (p["tier"], band_area(f), cells)


def test_no_hail():
    out = swath.bands_geojson(np.full((5, 5), 0.5), top=0, left=0, dlat=1, dlon=1)
    assert out["features"] == [] and out["max_in"] == 0.5


if __name__ == "__main__":
    for name, fn in list(globals().items()):
        if name.startswith("test_"):
            fn()
            print("ok", name)
