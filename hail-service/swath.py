"""Hail grid → smooth, color-banded GeoJSON for the canvass map.

The NOAA MRMS hail product (MESH) is a grid of ~1 km cells, each holding the biggest hail the radar estimated there.
This turns that grid into four filled bands (isobands) that Leaflet can draw:

  tier 1  0.75"–1.00"  #FDE047  penny to quarter      (edge of the storm)
  tier 2  1.00"–1.50"  #FB923C  quarter to ping-pong  (prime canvassing)
  tier 3  1.50"–2.00"  #EF4444  ping-pong to hen egg  (high damage probability)
  tier 4  2.00"+       #A855F7  golf ball and up      (severe damage core)

How: for each band, mark the cells in that size range, trace the outline of the marked cells (outer edges and the
holes where a bigger band sits inside), cut the radar-square stair-steps diagonally and round the corners off (Chaikin
smoothing) so the bands look like storm paths rather than squares. Neighboring bands share the exact same traced edge, so they meet without gaps.

Pure Python + numpy, so it can be tested without the GRIB reader (see test_swath.py).
"""
import math

import numpy as np

TIERS = [
    {"tier": 1, "min": 0.75, "max": 1.00, "color": "#FDE047", "line": "#CA8A04", "label": '0.75"–1" · penny to quarter'},
    {"tier": 2, "min": 1.00, "max": 1.50, "color": "#FB923C", "line": "#C2410C", "label": '1"–1.5" · quarter to ping-pong'},
    {"tier": 3, "min": 1.50, "max": 2.00, "color": "#EF4444", "line": "#B91C1C", "label": '1.5"–2" · ping-pong to hen egg'},
    {"tier": 4, "min": 2.00, "max": None, "color": "#A855F7", "line": "#7E22CE", "label": '2"+ · golf ball and up'},
]

# Directions on the cell-corner lattice: x grows east (columns), y grows south (rows, north row first).
# Every traced edge keeps the marked cells on its right-hand side, so outer rings run clockwise on screen and holes
# run the other way (bands_geojson flips both for GeoJSON).


def _edges(mask):
    """Boundary edges of the marked cells, as (x0, y0, x1, y1) on the corner lattice."""
    p = np.pad(mask.astype(bool), 1)
    inside = p[1:-1, 1:-1]
    out = []
    for nb, (ax, ay, bx, by) in (
        (p[:-2, 1:-1], (0, 0, 1, 0)),   # nothing above → top edge, heading east
        (p[1:-1, 2:], (1, 0, 1, 1)),    # nothing to the right → right edge, heading south
        (p[2:, 1:-1], (1, 1, 0, 1)),    # nothing below → bottom edge, heading west
        (p[1:-1, :-2], (0, 1, 0, 0)),   # nothing to the left → left edge, heading north
    ):
        rows, cols = np.nonzero(inside & ~nb)
        for r, c in zip(rows.tolist(), cols.tolist()):
            out.append((c + ax, r + ay, c + bx, r + by))
    return out


def trace_rings(mask):
    """Closed rings (lists of corner points) around the marked cells. Where two marked cells touch only at a corner,
    the ring turns into its own cell, so they come out as two rings that share a point rather than one figure-eight."""
    edges = _edges(mask)
    by_start = {}
    for i, (x0, y0, x1, y1) in enumerate(edges):
        by_start.setdefault((x0, y0), []).append(i)

    def nxt(i):
        x0, y0, x1, y1 = edges[i]
        dx, dy = x1 - x0, y1 - y0
        outs = by_start[(x1, y1)]
        if len(outs) == 1:
            return outs[0]
        for want in ((-dy, dx), (dx, dy), (dy, -dx)):   # right turn, straight on, left turn
            for j in outs:
                a0, b0, a1, b1 = edges[j]
                if (a1 - a0, b1 - b0) == want:
                    return j
        return outs[0]

    seen = [False] * len(edges)
    rings = []
    for start in range(len(edges)):
        if seen[start]:
            continue
        ring, i = [], start
        while not seen[i]:
            seen[i] = True
            ring.append((edges[i][0], edges[i][1]))
            i = nxt(i)
        rings.append({"pts": ring, "probe": _probe(edges[start])})
    return rings


def _probe(edge):
    """Center of the marked cell on the right of an edge — a point that is never on any traced line."""
    x0, y0, x1, y1 = edge
    dx, dy = x1 - x0, y1 - y0
    return ((x0 + x1) / 2 - dy * 0.5, (y0 + y1) / 2 + dx * 0.5)


def signed_area(pts):
    s = 0.0
    for (x0, y0), (x1, y1) in zip(pts, pts[1:] + pts[:1]):
        s += x0 * y1 - x1 * y0
    return s / 2   # > 0: outer ring (clockwise on screen), < 0: hole


def point_in(pt, pts):
    x, y = pt
    inside = False
    for (x0, y0), (x1, y1) in zip(pts, pts[1:] + pts[:1]):
        if (y0 > y) != (y1 > y) and x < x0 + (y - y0) * (x1 - x0) / (y1 - y0):
            inside = not inside
    return inside


def midpoints(pts):
    """Each traced side is one cell long; joining their middles cuts every stair-step diagonally (like marching
    squares). It depends only on the sides themselves, so two bands sharing an edge still get the identical line."""
    return [((x0 + x1) / 2, (y0 + y1) / 2) for (x0, y0), (x1, y1) in zip(pts, pts[1:] + pts[:1])]


def drop_straight(pts):
    """Drop points that sit on a straight line between their neighbors."""
    n = len(pts)
    out = []
    for i in range(n):
        (ax, ay), (bx, by), (cx, cy) = pts[i - 1], pts[i], pts[(i + 1) % n]
        if (bx - ax) * (cy - by) - (by - ay) * (cx - bx) != 0:
            out.append(pts[i])
    return out or pts


def chaikin(pts, rounds=2):
    """Corner cutting: each side is replaced by the points at 1/4 and 3/4 along it. Gives the bands curved edges."""
    for _ in range(rounds):
        out = []
        for (x0, y0), (x1, y1) in zip(pts, pts[1:] + pts[:1]):
            out.append((0.75 * x0 + 0.25 * x1, 0.75 * y0 + 0.25 * y1))
            out.append((0.25 * x0 + 0.75 * x1, 0.25 * y0 + 0.75 * y1))
        pts = out
    return pts


def polygons(mask, smooth=3):
    """Marked cells → [[outer ring, hole, hole…], …] on the corner lattice (rings not yet closed)."""
    rings = trace_rings(mask)
    outers = [r for r in rings if signed_area(r["pts"]) > 0]
    holes = [r for r in rings if signed_area(r["pts"]) < 0]
    for o in outers:
        o["area"], o["holes"] = signed_area(o["pts"]), []
    for h in holes:
        # the cell just outside the hole belongs to the band; the smallest outer ring around it owns the hole
        owners = [o for o in outers if point_in(h["probe"], o["pts"])]
        if owners:
            min(owners, key=lambda o: o["area"])["holes"].append(h)
    shape = lambda pts: chaikin(drop_straight(midpoints(pts)), smooth) if smooth else drop_straight(pts)
    return [[shape(o["pts"])] + [shape(h["pts"]) for h in o["holes"]] for o in outers]


def bands_geojson(inches, top, left, dlat, dlon, smooth=3):
    """inches: 2-D array, first row northernmost. top / left: latitude of the grid's north edge and longitude of its
    west edge (cell edges, not centers). Returns a GeoJSON FeatureCollection, one MultiPolygon feature per band that
    has any hail in it, plus the biggest hail in the area."""
    v = np.nan_to_num(np.asarray(inches, dtype=float), nan=0.0)
    # traced rings run clockwise on the map (holes the other way); GeoJSON wants outer rings counter-clockwise
    to_geo = lambda ring: [[round(left + x * dlon, 5), round(top - y * dlat, 5)] for x, y in reversed(ring)]
    feats = []
    for t in TIERS:
        mask = (v >= t["min"]) & (v < (t["max"] if t["max"] is not None else math.inf))
        if not mask.any():
            continue
        polys = []
        for rings in polygons(mask, smooth):
            geo = []
            for ring in rings:
                g = to_geo(ring)
                g.append(g[0])
                geo.append(g)
            polys.append(geo)
        feats.append({"type": "Feature", "properties": {k: t[k] for k in ("tier", "min", "max", "color", "line", "label")},
                      "geometry": {"type": "MultiPolygon", "coordinates": polys}})
    biggest = float(v.max()) if v.size else 0.0
    return {"type": "FeatureCollection", "features": feats, "max_in": round(biggest, 2)}
