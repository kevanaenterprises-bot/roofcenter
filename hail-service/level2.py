"""NEXRAD Level II: the radar's own scan, read straight from the archive, for the sharp close-up in the storm replay.

The map tiles the replay normally shows (Iowa Environmental Mesonet) are made from the NWS's Level III pictures and stop
getting sharper past about zoom 11, which is a few miles across. Zoomed in on a neighborhood they're blocks of color.
Level II is what the radar actually measured: at the lowest tilt (0.5°) reflectivity is one value every 250 m along
each beam and a beam every 0.5° around the circle (the "super-resolution" cut), so close in, a cell is a few hundred
meters across. This reads that one sweep and draws map tiles from it, gate by gate, with no smoothing.

Files: the public NEXRAD Level II archive on AWS (no account or key), one file per volume scan (every 4–10 minutes):
  https://unidata-nexrad-level2.s3.amazonaws.com/2024/05/23/KTLX/KTLX20240523_000414_V06    (.gz on older files)
NOAA's old bucket (noaa-nexrad-level2) was retired; Unidata's has the same files.

File layout (NWS ICD 2620010): a 24-byte volume header, then "LDM records", each a 4-byte big-endian length and a
bzip2 block of radar messages. The first record is site metadata; each later one holds ~120 radials. Radials are
message type 31: a data header, then one block per moment (REF reflectivity, VEL, SW, ZDR, PHI, RHO, CFP). The volume
starts at the lowest tilt, so only the first ~1 MB of a ~10 MB file is read: the download stops as soon as the next
tilt begins.
"""
import bz2
import gzip
import io
import struct
import urllib.request

import numpy as np

AZ_BINS = 720           # 0.5° bins around the circle
CTM = 12                # bytes of legacy "CTM" header in front of each message
OTHER_MSG = 2432        # every message that isn't type 31 is padded to this size


class Sweep:
    """One tilt of one moment: values[radial, gate] in the moment's units (NaN = nothing there), plus where each sits."""

    def __init__(self, moment, elev, az, values, first_m, gap_m):
        self.moment, self.elev, self.first_m, self.gap_m = moment, elev, first_m, gap_m
        self.az = az                        # beam center azimuth, degrees clockwise from north, one per radial
        self.values = values                # float32 [radials, gates]
        # azimuth (0.5° bin) → radial row: each bin gets the radial whose center is nearest
        order = np.argsort(az)
        centers = np.arange(AZ_BINS) * (360.0 / AZ_BINS) + 180.0 / AZ_BINS
        a = az[order]
        pos = np.searchsorted(a, centers)
        lo, hi = (pos - 1) % len(a), pos % len(a)
        dlo = np.abs((centers - a[lo] + 180) % 360 - 180)
        dhi = np.abs((centers - a[hi] + 180) % 360 - 180)
        self.lookup = np.where(dlo <= dhi, order[lo], order[hi]).astype(np.int32)
        # a bin with no radial within 1° of it (a gap in the sweep) shows nothing
        self.gap = np.minimum(dlo, dhi) > 1.0

    @property
    def range_m(self):
        return self.first_m + self.gap_m * (self.values.shape[1] - 0.5)


def _all_messages(f):
    """(type, body) for each radar message of a Level II file (a file-like opened at the start), read as it comes.

    Since 2016 the messages are in bzip2 "LDM records" (a 4-byte length, then the block). Older archive files (they're
    the .gz ones) hold the messages uncompressed straight after the volume header."""
    head = f.read(24)
    if len(head) < 24 or not head.startswith(b"AR2V"):
        raise ValueError("not a NEXRAD Level II file")
    first = f.read(8)
    if len(first) < 8:
        return
    if first[4:7] == b"BZh":
        size_b, rest = first[:4], first[4:]
        while True:
            size = abs(struct.unpack(">i", size_b)[0])
            if size == 0:
                return
            block = rest + f.read(size - len(rest))
            if len(block) < size:
                return   # a cut-off file: keep what was read
            yield from _messages(bz2.decompress(block) if block[:3] == b"BZh" else block)
            size_b, rest = f.read(4), b""
            if len(size_b) < 4:
                return
    else:
        buf = first
        while True:
            need = CTM + 16 - len(buf)
            if need > 0:
                buf += f.read(need)
            if len(buf) < CTM + 16:
                return
            size_hw, _chan, mtype = struct.unpack_from(">HBB", buf, CTM)
            total = CTM + size_hw * 2 if mtype == 31 and size_hw else OTHER_MSG
            buf += f.read(total - len(buf))
            if len(buf) < total:
                return
            yield from _messages(buf)
            buf = b""


def _messages(rec):
    """(type, body) for each radar message in one record."""
    pos, n = 0, len(rec)
    while pos + CTM + 16 <= n:
        size_hw, _chan, mtype = struct.unpack_from(">HBB", rec, pos + CTM)
        if mtype == 31 and size_hw:
            end = pos + CTM + size_hw * 2
            yield mtype, memoryview(rec)[pos + CTM + 16:end]
            pos = end
        else:
            yield mtype, None
            pos += OTHER_MSG


def _radial(body):
    """One message-31 radial → (azimuth, elevation number, elevation angle, status, {moment: (gates, first_m, gap_m)})."""
    az, = struct.unpack_from(">f", body, 12)
    status, elev_num = struct.unpack_from(">BB", body, 21)
    elev, = struct.unpack_from(">f", body, 24)
    count, = struct.unpack_from(">H", body, 30)
    moments = {}
    for k in range(min(count, 10)):
        ptr, = struct.unpack_from(">I", body, 32 + 4 * k)
        if ptr <= 0 or ptr + 28 > len(body):
            continue
        if bytes(body[ptr:ptr + 4]) == b"RVOL":   # volume block: where the radar is
            moments["_site"] = struct.unpack_from(">ff", body, ptr + 8)
            continue
        if body[ptr] != ord("D"):
            continue
        name = bytes(body[ptr + 1:ptr + 4]).decode("ascii", "replace")
        ngates, first, gap = struct.unpack_from(">Hhh", body, ptr + 8)
        word, = struct.unpack_from(">B", body, ptr + 19)
        scale, offset = struct.unpack_from(">ff", body, ptr + 20)
        dt = ">u2" if word == 16 else "u1"
        raw = np.frombuffer(body, dtype=dt, count=ngates, offset=ptr + 28).astype(np.float32)
        vals = (raw - offset) / scale if scale else raw
        vals[raw <= 1] = np.nan      # 0 = below threshold, 1 = range folded
        moments[name] = (vals, float(first), float(gap))
    return az, elev_num, elev, status, moments


def read_sweep(f, moment="REF"):
    """The lowest tilt that has `moment`, from a Level II file-like (stops reading as soon as that tilt is complete)."""
    rows, azs, elev_num, elev, first, gap, site = [], [], None, None, None, None, None
    for mtype, body in _all_messages(f):
        if mtype != 31 or body is None or len(body) < 40:
            continue
        az, num, ang, status, moments = _radial(body)
        site = site or moments.get("_site")
        if elev_num is not None and num != elev_num:
            break             # the next tilt began
        if moment not in moments:
            continue
        vals, f0, g0 = moments[moment]
        if elev_num is None:
            elev_num, elev, first, gap = num, ang, f0, g0
        rows.append(vals)
        azs.append(az)
        if status in (2, 4) and len(rows) > 300:   # end of elevation / end of volume
            break
    if not rows:
        raise ValueError(f"no {moment} in this volume")
    width = max(len(r) for r in rows)
    values = np.full((len(rows), width), np.nan, dtype=np.float32)
    for i, r in enumerate(rows):
        values[i, :len(r)] = r
    if not site:
        raise ValueError("this volume doesn't say where the radar is")
    s = Sweep(moment, elev, np.asarray(azs, dtype=np.float64), values, first, gap)
    s.lat, s.lon = float(site[0]), float(site[1])
    return s


def open_url(url, timeout=60):
    """A file-like over a Level II file on the web, gunzipped on the fly for the older .gz files (read as it downloads)."""
    req = urllib.request.Request(url, headers={"User-Agent": "DentCenter-radar/1.0"})
    r = urllib.request.urlopen(req, timeout=timeout)
    stream = io.BufferedReader(r, buffer_size=1 << 16)
    if stream.peek(2)[:2] == b"\x1f\x8b":
        return gzip.GzipFile(fileobj=stream)
    return stream


def sweep_from_url(url, moment="REF"):
    f = open_url(url)
    try:
        return read_sweep(f, moment)
    finally:
        try:
            f.close()
        except Exception:  # noqa: BLE001
            pass
