"""Road analysis on the dashboard's own Kulai road network (OpenStreetMap), ported from the dashboard engine.

The network file (data/kulai_network.json.gz) is exported from the dashboard data with the dashboard's own engine
(tools/export_network.mjs), so roads, modelled speeds, facility locations and the emergency-corridor weights are the
ones the dashboard uses. Live values come only from stored TomTom answers; nothing here invents roads or speeds.

Rules kept from the dashboard engine:
- speeds: OSM maxspeed where tagged, else the documented road-class speed; a live TomTom speed replaces it on the
  roads a TomTom segment was matched to;
- matching a TomTom line to OSM roads: samples along each candidate road within 20 m of the line, same direction;
- route choices: best route, then re-weighting the roads already used (x2, x4, x8); a choice is kept if at most 60 %
  of it is shared with each route already offered and it takes at most 1.6x the best time.
"""
from __future__ import annotations

import gzip
import json
import math
from dataclasses import dataclass, field
from pathlib import Path

import numpy as np
from scipy.sparse import csr_matrix
from scipy.sparse.csgraph import dijkstra as cs_dijkstra

R_EARTH = 6371008.8
MATCH_TOLERANCE_M = 20.0
CATEGORIES = ("fire", "health", "police", "apm")
CATEGORY_LABEL = {
    "fire": "Fire and rescue stations",
    "health": "Hospitals and clinics",
    "police": "Police stations",
    "apm": "Civil defence (APM)",
    "all": "All emergency facilities",
}
OPTION_PENALTIES = (2.0, 4.0, 8.0)
OPTION_MAX_OVERLAP = 0.6
OPTION_MAX_STRETCH = 1.6
INF = float("inf")


def category_matches(fac: dict, category: str) -> bool:
    if category == "all":
        return True
    if category == "health":
        return fac["category"] in ("hospital", "clinic")
    return fac["category"] == category


@dataclass
class CostModel:
    """Travel time per edge (seconds). time = inf on closed or disallowed edges; raw_time ignores closures."""

    speed: np.ndarray
    raw_time: np.ndarray
    time: np.ndarray
    speed_source: np.ndarray  # 0 = road-class assumption, 1 = OSM maxspeed, 2 = live TomTom
    closed: frozenset = field(default_factory=frozenset)


@dataclass
class Route:
    ok: bool
    pieces: list  # [(edge, t0, t1)]
    time_s: float = 0.0
    length_m: float = 0.0
    source_index: int = -1
    coords: list = field(default_factory=list)
    message: str = ""


class Network:
    def __init__(self, path: str | Path):
        with gzip.open(path, "rt", encoding="utf-8") as fh:
            d = json.load(fh)
        if d.get("format") != "kulai-network/1":
            raise ValueError(f"{path}: not a kulai-network/1 file")
        self.meta = d["meta"]
        self.classes: list[str] = d["classes"]
        self.names: list[str] = d["names"]
        nd = d["nodes"]
        self.node_lon = np.cumsum(np.asarray(nd["lon"], dtype=np.int64)) / 1e6
        self.node_lat = np.cumsum(np.asarray(nd["lat"], dtype=np.int64)) / 1e6
        self.node_in_area = np.asarray(nd["inArea"], dtype=bool)
        self.n_nodes = len(self.node_lon)
        ed = d["edges"]
        self.eu = np.asarray(ed["u"], dtype=np.int64)
        self.ev = np.asarray(ed["v"], dtype=np.int64)
        self.elen = np.asarray(ed["len"], dtype=np.float64)
        self.oneway = np.asarray(ed["oneway"], dtype=bool)
        self.allowed = np.asarray(ed["allowed"], dtype=bool)
        self.snap_ok = np.asarray(ed["snapOk"], dtype=bool)
        self.match_ok = np.asarray(ed["matchOk"], dtype=bool)
        self.kulai = np.asarray(ed["kulai"], dtype=bool)
        self.base_speed = np.asarray(ed["speed"], dtype=np.float64)
        self.base_speed_source = np.asarray(ed["speedSource"], dtype=np.uint8)
        self.hw = np.asarray(ed["hw"], dtype=np.int64)
        self.label_idx = np.asarray(ed["label"], dtype=np.int64)
        self.via_idx = np.asarray(ed["via"], dtype=np.int64)
        self.importance = np.asarray(ed["importance"], dtype=np.int64)
        self.n_edges = len(self.eu)
        gm = d["geometry"]
        self.goff = np.asarray(gm["off"], dtype=np.int64)
        self.glon = np.cumsum(np.asarray(gm["lon"], dtype=np.int64)) / 1e6
        self.glat = np.cumsum(np.asarray(gm["lat"], dtype=np.int64)) / 1e6
        self.facilities: list[dict] = d["facilities"]
        self.monitoring_points: list[dict] = d["monitoringPoints"]
        self.places: list[dict] = d["places"]
        self.fac_by_id = {f["id"]: f for f in self.facilities}

        # local metric projection (equirectangular around the study area; error well under 0.1 % here)
        self.lat0 = float(np.mean(self.node_lat))
        self.lon0 = float(np.mean(self.node_lon))
        self.kx = R_EARTH * math.cos(math.radians(self.lat0)) * math.pi / 180.0
        self.ky = R_EARTH * math.pi / 180.0
        self.gx = (self.glon - self.lon0) * self.kx
        self.gy = (self.glat - self.lat0) * self.ky
        # cumulative length along each edge's geometry
        seg_len = np.hypot(np.diff(self.gx), np.diff(self.gy))
        first = np.zeros(len(self.gx), dtype=bool)
        first[self.goff[:-1]] = True
        step = np.concatenate([[0.0], seg_len])
        step[first] = 0.0
        cs = np.cumsum(step)
        start_val = np.repeat(cs[self.goff[:-1]], np.diff(self.goff))
        self.gcum = cs - start_val
        self.edge_geom_len = self.gcum[self.goff[1:] - 1]

        # segments (vertex k -> k+1 inside an edge) and a 250 m grid index over them
        vert_edge = np.repeat(np.arange(self.n_edges), np.diff(self.goff))
        last = np.zeros(len(self.gx), dtype=bool)
        last[self.goff[1:] - 1] = True
        seg = np.nonzero(~last)[0]
        self.seg_k = seg
        self.seg_edge = vert_edge[seg]
        self._build_grid(250.0)

        # directed arcs for routing (structure is fixed; weights depend on the cost model)
        fwd = np.arange(self.n_edges)
        back = np.nonzero(~self.oneway)[0]
        self.arc_from = np.concatenate([self.eu[fwd], self.ev[back]])
        self.arc_to = np.concatenate([self.ev[fwd], self.eu[back]])
        self.arc_edge = np.concatenate([fwd, back])
        self.arc_dir = np.concatenate([np.zeros(len(fwd), np.int8), np.ones(len(back), np.int8)])

        self.base = self.model()
        self.fac_loc = {f["id"]: (f["loc"]["edge"], f["loc"]["t"]) for f in self.facilities if f.get("loc")}

    # ------------------------------------------------------------------------------------------------ geometry
    def project(self, lon, lat):
        return (np.asarray(lon) - self.lon0) * self.kx, (np.asarray(lat) - self.lat0) * self.ky

    def _build_grid(self, cell: float):
        self.cell = cell
        self.x0 = float(self.gx.min()) - cell
        self.y0 = float(self.gy.min()) - cell
        self.nx = int((self.gx.max() - self.x0) // cell) + 2
        self.ny = int((self.gy.max() - self.y0) // cell) + 2
        k = self.seg_k
        ax, ay, bx, by = self.gx[k], self.gy[k], self.gx[k + 1], self.gy[k + 1]
        cx0 = ((np.minimum(ax, bx) - self.x0) // cell).astype(np.int64)
        cx1 = ((np.maximum(ax, bx) - self.x0) // cell).astype(np.int64)
        cy0 = ((np.minimum(ay, by) - self.y0) // cell).astype(np.int64)
        cy1 = ((np.maximum(ay, by) - self.y0) // cell).astype(np.int64)
        cells, segs = [], []
        simple = (cx0 == cx1) & (cy0 == cy1)
        si = np.nonzero(simple)[0]
        cells.append(cy0[si] * self.nx + cx0[si])
        segs.append(si)
        for i in np.nonzero(~simple)[0]:
            xs = np.arange(cx0[i], cx1[i] + 1)
            ys = np.arange(cy0[i], cy1[i] + 1)
            c = (ys[:, None] * self.nx + xs[None, :]).ravel()
            cells.append(c)
            segs.append(np.full(len(c), i))
        cells = np.concatenate(cells)
        segs = np.concatenate(segs)
        order = np.argsort(cells, kind="stable")
        self.grid_cells = cells[order]
        self.grid_segs = segs[order]

    def _segs_in_cells(self, cx0, cx1, cy0, cy1) -> np.ndarray:
        cx0, cy0 = max(cx0, 0), max(cy0, 0)
        cx1, cy1 = min(cx1, self.nx - 1), min(cy1, self.ny - 1)
        if cx0 > cx1 or cy0 > cy1:
            return np.empty(0, dtype=np.int64)
        out = []
        for cy in range(cy0, cy1 + 1):
            lo = np.searchsorted(self.grid_cells, cy * self.nx + cx0, side="left")
            hi = np.searchsorted(self.grid_cells, cy * self.nx + cx1, side="right")
            if hi > lo:
                out.append(self.grid_segs[lo:hi])
        return np.unique(np.concatenate(out)) if out else np.empty(0, dtype=np.int64)

    def segs_in_bbox(self, minx, miny, maxx, maxy) -> np.ndarray:
        c = self.cell
        return self._segs_in_cells(int((minx - self.x0) // c), int((maxx - self.x0) // c), int((miny - self.y0) // c), int((maxy - self.y0) // c))

    def _closest_on_segs(self, x, y, s):
        """For segment indices s: (t along segment, squared distance, foot x, foot y)."""
        k = self.seg_k[s]
        ax, ay = self.gx[k], self.gy[k]
        dx, dy = self.gx[k + 1] - ax, self.gy[k + 1] - ay
        L2 = dx * dx + dy * dy
        t = np.where(L2 > 0, ((x - ax) * dx + (y - ay) * dy) / np.where(L2 > 0, L2, 1), 0.0)
        t = np.clip(t, 0.0, 1.0)
        px, py = ax + t * dx, ay + t * dy
        return t, (x - px) ** 2 + (y - py) ** 2, px, py

    def nearest_edge(self, lon: float, lat: float, mask: np.ndarray | None = None, max_dist: float = 5000.0):
        """Nearest edge (allowed by mask) to a point: (edge, t along edge 0..1, distance m) or None."""
        x, y = self.project(lon, lat)
        x, y = float(x), float(y)
        c = self.cell
        cx, cy = int((x - self.x0) // c), int((y - self.y0) // c)
        best = None
        best_d2 = INF
        rings = int(math.ceil(max_dist / c)) + 1
        for r in range(rings + 1):
            if best is not None and (r - 1) * c > math.sqrt(best_d2):
                break
            s = self._segs_in_cells(cx - r, cx + r, cy - r, cy + r)
            if not len(s):
                continue
            if mask is not None:
                s = s[mask[self.seg_edge[s]]]
                if not len(s):
                    continue
            t, d2, _, _ = self._closest_on_segs(x, y, s)
            i = int(np.argmin(d2))
            if d2[i] < best_d2:
                best_d2 = float(d2[i])
                k = int(self.seg_k[s[i]])
                e = int(self.seg_edge[s[i]])
                along = self.gcum[k] + t[i] * (self.gcum[k + 1] - self.gcum[k])
                total = self.edge_geom_len[e]
                best = (e, float(along / total) if total > 0 else 0.0)
        if best is None or math.sqrt(best_d2) > max_dist:
            return None
        return best[0], best[1], math.sqrt(best_d2)

    def snap(self, lon: float, lat: float, max_dist: float = 5000.0):
        """Snap to the nearest allowed edge of the main road component (as the dashboard snaps)."""
        return self.nearest_edge(lon, lat, self.snap_ok, max_dist)

    def point_at(self, e: int, t: float):
        o, n = int(self.goff[e]), int(self.goff[e + 1])
        total = self.edge_geom_len[e]
        target = min(max(t, 0.0), 1.0) * total
        cum = self.gcum[o:n]
        k = int(np.searchsorted(cum, target, side="right")) - 1
        k = min(max(k, 0), n - o - 2)
        seg = cum[k + 1] - cum[k]
        f = (target - cum[k]) / seg if seg > 0 else 0.0
        f = min(max(f, 0.0), 1.0)
        i = o + k
        return (float(self.glon[i] + f * (self.glon[i + 1] - self.glon[i])), float(self.glat[i] + f * (self.glat[i + 1] - self.glat[i])))

    def edge_slice(self, e: int, t0: float, t1: float) -> list:
        o, n = int(self.goff[e]), int(self.goff[e + 1])
        total = self.edge_geom_len[e]
        a, b = min(t0, t1) * total, max(t0, t1) * total
        pts = [self.point_at(e, min(t0, t1))]
        for k in range(o, n):
            if a + 1e-6 < self.gcum[k] < b - 1e-6:
                pts.append((float(self.glon[k]), float(self.glat[k])))
        pts.append(self.point_at(e, max(t0, t1)))
        if t0 > t1:
            pts.reverse()
        return pts

    def edge_label(self, e: int) -> str:
        return self.names[int(self.label_idx[e])]

    def highway(self, e: int) -> str:
        return self.classes[int(self.hw[e])]

    def edges_near_point(self, lon: float, lat: float, radius: float = 20.0) -> list[int]:
        x, y = self.project(lon, lat)
        x, y = float(x), float(y)
        s = self.segs_in_bbox(x - radius, y - radius, x + radius, y + radius)
        if not len(s):
            return []
        _, d2, _, _ = self._closest_on_segs(x, y, s)
        e = self.seg_edge[s[d2 <= radius * radius]]
        e = e[self.allowed[e]]
        return sorted(set(int(v) for v in e))

    def match_line(self, coords: list, directed: bool = True, tol: float = MATCH_TOLERANCE_M) -> list[int]:
        """OSM edges along a TomTom line (port of the dashboard's matchLineToEdges)."""
        if not coords or len(coords) < 2:
            return []
        lx, ly = self.project([c[0] for c in coords], [c[1] for c in coords])
        lx, ly = np.asarray(lx, float), np.asarray(ly, float)
        if len(lx) < 2:
            return []
        s = self.segs_in_bbox(lx.min() - tol, ly.min() - tol, lx.max() + tol, ly.max() + tol)
        cands = np.unique(self.seg_edge[s]) if len(s) else np.empty(0, dtype=np.int64)
        cands = cands[self.match_ok[cands]]
        if not len(cands):
            return []
        ax, ay = lx[:-1], ly[:-1]
        dx, dy = lx[1:] - ax, ly[1:] - ay
        L2 = dx * dx + dy * dy
        nseg = len(ax)
        out = []
        for e in cands:
            e = int(e)
            k = max(3, min(40, int(math.ceil(self.elen[e] / 25.0))))
            ts = [0.05 + 0.9 * i / (k - 1) for i in range(k)]
            pts = np.array([self.point_at(e, t) for t in ts])
            p2 = np.array([self.point_at(e, min(1.0, t + 0.02)) for t in ts])
            p1 = np.array([self.point_at(e, max(0.0, t - 0.02)) for t in ts])
            px, py = self.project(pts[:, 0], pts[:, 1])
            # distance of each sample (rows) to each line segment (columns)
            tt = np.where(L2 > 0, ((px[:, None] - ax[None, :]) * dx[None, :] + (py[:, None] - ay[None, :]) * dy[None, :]) / np.where(L2 > 0, L2, 1)[None, :], 0.0)
            tc = np.clip(tt, 0.0, 1.0)
            fx, fy = ax[None, :] + tc * dx[None, :], ay[None, :] + tc * dy[None, :]
            d2 = (px[:, None] - fx) ** 2 + (py[:, None] - fy) ** 2
            j = np.argmin(d2, axis=1)
            dmin = np.sqrt(d2[np.arange(k), j])
            beyond = (((j == 0) & (tt[np.arange(k), j] <= 0)) | ((j == nseg - 1) & (tt[np.arange(k), j] >= 1))) & (d2[np.arange(k), j] > 9)
            if np.any(dmin > tol) or np.any(beyond):
                continue
            nrm = np.sqrt(L2[j])
            nrm = np.where(nrm > 0, nrm, 1)
            ux, uy = dx[j] / nrm, dy[j] / nrm
            qx2, qy2 = self.project(p2[:, 0], p2[:, 1])
            qx1, qy1 = self.project(p1[:, 0], p1[:, 1])
            mx, my = qx2 - qx1, qy2 - qy1
            m = np.hypot(mx, my)
            m = np.where(m > 0, m, 1)
            cos = float(np.mean((mx * ux + my * uy) / m))
            if (directed and self.oneway[e]) and cos < 0.6:
                continue
            if not (directed and self.oneway[e]) and abs(cos) < 0.6:
                continue
            out.append(e)
        return out

    # ------------------------------------------------------------------------------------------------ cost models
    def model(self, live_speed: dict | None = None, closed: set | None = None, restricted: dict | None = None) -> CostModel:
        speed = self.base_speed.copy()
        src = self.base_speed_source.copy()
        if live_speed:
            idx = np.fromiter(live_speed.keys(), dtype=np.int64)
            val = np.fromiter(live_speed.values(), dtype=np.float64)
            ok = val > 0
            speed[idx[ok]] = val[ok]
            src[idx[ok]] = 2
        if restricted:
            for e, f in restricted.items():
                speed[e] = speed[e] * f
        speed = np.maximum(speed, 0.5)
        raw = self.elen / (speed / 3.6)
        time = np.where(self.allowed, raw, INF)
        closed = frozenset(closed or ())
        if closed:
            time[np.fromiter(closed, dtype=np.int64)] = INF
        return CostModel(speed=speed, raw_time=raw, time=time, speed_source=src, closed=closed)

    # ------------------------------------------------------------------------------------------------ searches
    def _csr(self, cost: np.ndarray, locs: list, cm: CostModel):
        """CSR graph over the road nodes plus one virtual source node per location (edge, t)."""
        w = cost[self.arc_edge]
        ok = np.isfinite(w)
        rows = [self.arc_from[ok]]
        cols = [self.arc_to[ok]]
        wts = [w[ok]]
        aidx = [np.nonzero(ok)[0]]
        n = self.n_nodes
        for i, (e, t) in enumerate(locs):
            if not self.allowed[e]:
                continue
            c = cm.raw_time[e]
            rows.append(np.array([n + i]))
            cols.append(np.array([self.ev[e]]))
            wts.append(np.array([(1 - t) * c]))
            aidx.append(np.array([-1 - 2 * i]))  # virtual arc to v
            if not self.oneway[e]:
                rows.append(np.array([n + i]))
                cols.append(np.array([self.eu[e]]))
                wts.append(np.array([t * c]))
                aidx.append(np.array([-2 - 2 * i]))  # virtual arc to u
        r = np.concatenate(rows)
        cl = np.concatenate(cols)
        wt = np.maximum(np.concatenate(wts), 1e-9)
        ai = np.concatenate(aidx)
        # keep the cheapest arc for each (from, to) pair; csr would otherwise add parallel arcs up
        order = np.lexsort((wt, cl, r))
        r, cl, wt, ai = r[order], cl[order], wt[order], ai[order]
        first = np.ones(len(r), dtype=bool)
        first[1:] = (r[1:] != r[:-1]) | (cl[1:] != cl[:-1])
        r, cl, wt, ai = r[first], cl[first], wt[first], ai[first]
        size = n + len(locs)
        g = csr_matrix((wt, (r, cl)), shape=(size, size))
        g.sort_indices()
        # arc index for every stored entry, aligned with g.data (csr keeps the order for sorted, unique input)
        return g, r, cl, ai

    def search(self, cm: CostModel, locs: list, cost: np.ndarray | None = None):
        """Multi-source travel-time search from locations [(edge, t)] over the road nodes."""
        cost = cm.time if cost is None else cost
        g, r, cl, ai = self._csr(cost, locs, cm)
        n = self.n_nodes
        idx = [n + i for i, (e, _) in enumerate(locs) if self.allowed[e]]
        if not idx:
            return np.full(n, INF), None, None, (g, r, cl, ai)
        dist, pred, srcs = cs_dijkstra(g, directed=True, indices=idx, min_only=True, return_predecessors=True)
        return dist[:n], pred, srcs, (g, r, cl, ai)

    def route(self, cm: CostModel, origins: list, dest: tuple, cost: np.ndarray | None = None) -> Route:
        """Fastest route from the nearest origin [(edge, t)] to dest (edge, t)."""
        if not origins:
            return Route(False, [], message="no origin")
        if dest is None:
            return Route(False, [], message="no destination")
        dist, pred, srcs, (g, r, cl, ai) = self.search(cm, origins, cost)
        if pred is None:
            return Route(False, [], message="no usable origin")
        de, dt = dest
        if not self.allowed[de]:
            return Route(False, [], message="destination road not usable")
        c = cm.raw_time[de]
        best, via = INF, None
        du = dist[self.eu[de]] + dt * c
        if du < best:
            best, via = du, "u"
        if not self.oneway[de]:
            dv = dist[self.ev[de]] + (1 - dt) * c
            if dv < best:
                best, via = dv, "v"
        # origin on the destination edge itself
        for i, (oe, ot) in enumerate(origins):
            if oe == de and (dt >= ot or not self.oneway[de]):
                d = abs(dt - ot) * c
                if d <= best:
                    return self._finish(cm, [(de, ot, dt)], i)
        if not math.isfinite(best):
            return Route(False, [], message="no passable route")
        node = int(self.eu[de] if via == "u" else self.ev[de])
        last_piece = (de, 0.0 if via == "u" else 1.0, dt)
        n = self.n_nodes
        back = []
        guard = 0
        src_index = int(srcs[node]) - n if srcs is not None else -1
        while guard < 1_000_000:
            guard += 1
            p = int(pred[node])
            if p < 0:
                break
            # locate the stored arc p -> node
            lo, hi = g.indptr[p], g.indptr[p + 1]
            j = lo + int(np.searchsorted(g.indices[lo:hi], node))
            a = int(ai[j])
            if a < 0:  # virtual arc from the origin location
                i = (-a - 1) // 2
                oe, ot = origins[i]
                back.append((oe, ot, 1.0) if (-a - 1) % 2 == 0 else (oe, ot, 0.0))
                src_index = i
                break
            e = int(self.arc_edge[a])
            back.append((e, 0.0, 1.0) if self.arc_dir[a] == 0 else (e, 1.0, 0.0))
            node = p
        back.reverse()
        pieces = [pc for pc in back + [last_piece] if abs(pc[2] - pc[1]) > 1e-9]
        return self._finish(cm, pieces, src_index)

    def _finish(self, cm: CostModel, pieces: list, source_index: int) -> Route:
        length = time = 0.0
        coords: list = []
        for e, t0, t1 in pieces:
            f = abs(t1 - t0)
            length += f * self.elen[e]
            time += f * cm.raw_time[e]
            seg = self.edge_slice(e, t0, t1)
            if coords:
                seg = seg[1:]
            coords.extend(seg)
        return Route(True, pieces, time_s=float(time), length_m=float(length), source_index=source_index, coords=coords)

    def overlap_share(self, a: Route, b: Route) -> float:
        if not a.pieces or not b.pieces or b.length_m <= 0:
            return 0.0
        on_a: dict = {}
        for e, t0, t1 in a.pieces:
            on_a.setdefault(e, []).append((min(t0, t1), max(t0, t1)))
        shared = 0.0
        for e, t0, t1 in b.pieces:
            for a0, a1 in on_a.get(e, ()):
                lo, hi = min(t0, t1), max(t0, t1)
                shared += max(0.0, min(hi, a1) - max(lo, a0)) * self.elen[e]
        return shared / b.length_m

    def route_options(self, cm: CostModel, origins: list, dest: tuple, max_routes: int = 3) -> list[Route]:
        best = self.route(cm, origins, dest)
        if not best.ok:
            return [best]
        out = [best]
        origin = [origins[best.source_index]] if best.source_index >= 0 else origins
        for P in OPTION_PENALTIES:
            if len(out) >= max_routes:
                break
            used = {e for r in out for e, _, _ in r.pieces}
            cost = cm.time.copy()
            ix = np.fromiter(used, dtype=np.int64)
            fin = np.isfinite(cost[ix])
            cost[ix[fin]] *= P
            r = self.route(cm, origin, dest, cost)
            if not r.ok:
                continue
            r.source_index = best.source_index
            if r.time_s > best.time_s * OPTION_MAX_STRETCH:
                continue
            if any(self.overlap_share(o, r) > OPTION_MAX_OVERLAP or self.overlap_share(r, o) > OPTION_MAX_OVERLAP for o in out):
                continue
            out.append(r)
        return out

    def via_name(self, r: Route) -> str:
        by: dict = {}
        for e, t0, t1 in r.pieces:
            nm = self.names[int(self.via_idx[e])]
            if nm:
                by[nm] = by.get(nm, 0.0) + abs(t1 - t0) * self.elen[e]
        return max(by, key=by.get) if by else ""

    # ------------------------------------------------------------------------------------------------ helpers
    def facilities_of(self, category: str) -> list[dict]:
        return [f for f in self.facilities if category_matches(f, category) and f["id"] in self.fac_loc]

    def locs_of(self, facs: list[dict]) -> list:
        return [self.fac_loc[f["id"]] for f in facs]


def load_network(data_dir: str | Path) -> Network:
    return Network(Path(data_dir) / "kulai_network.json.gz")
