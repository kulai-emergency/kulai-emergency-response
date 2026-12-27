"""The Python road analysis must give the same answers as the dashboard engine (fixtures/engine_reference.json)."""
import json
from pathlib import Path

import numpy as np

REF = json.loads((Path(__file__).parent / "fixtures" / "engine_reference.json").read_text())


def test_network_loaded(net):
    assert net.n_nodes == 24876 and net.n_edges == 33664
    assert len(net.facilities) == 13 and all(f["loc"] for f in net.facilities)
    assert len(net.places) == 7
    names = {p["name"] for p in net.places}
    assert {"Senai", "Kulai Town", "Bandar Putra Kulai", "Indahpura", "Saleng", "Sedenak", "Bukit Batu"} == names
    # one monitoring point on a main road at each key place, then corridor points
    kinds = [p["kind"] for p in net.monitoring_points]
    assert kinds[:7] == ["place"] * 7 and set(kinds[7:]) == {"corridor"}
    assert all(p["highway"] in ("motorway", "trunk", "primary", "secondary") for p in net.monitoring_points)


def test_routes_match_dashboard_engine(net):
    places = {p["id"]: p for p in net.places}
    for r in REF["routes"]:
        p = places[r["place"]]
        d = net.snap(p["lon"], p["lat"])
        assert d[0] == r["snapEdge"] and abs(d[1] - r["snapT"]) < 0.01
        opts = net.route_options(net.base, net.locs_of(net.facilities_of(r["cat"])), (d[0], d[1]))
        times = [o.time_s for o in opts if o.ok]
        assert len(times) == len(r["times"]), (r, times)
        assert max(abs(a - b) for a, b in zip(times, r["times"])) <= 1.0


def test_accessibility_count_matches(net):
    dist, *_ = net.search(net.base, list(net.fac_loc.values()))
    assert int((dist <= 600).sum()) == REF["within10All"]


def test_line_matching_matches(net):
    for L in REF["lines"]:
        assert sorted(net.match_line(L["coords"], directed=True)) == L["directed"]
        assert sorted(net.match_line(L["coords"], directed=False)) == L["undirected"]
        assert net.edges_near_point(L["coords"][0][0], L["coords"][0][1], 20) == L["near"]


def test_closure_reroutes_and_live_speed(net):
    p = next(p for p in net.places if p["id"] == "senai")
    d = net.snap(p["lon"], p["lat"])
    locs = net.locs_of(net.facilities_of("fire"))
    best = net.route(net.base, locs, (d[0], d[1]))
    assert best.ok
    mid = [e for e, t0, t1 in best.pieces][len(best.pieces) // 2]
    closed = net.model(closed={mid})
    alt = net.route(closed, locs, (d[0], d[1]))
    assert alt.ok and mid not in {e for e, _, _ in alt.pieces} and alt.time_s >= best.time_s
    slow = net.model(live_speed={e: 5.0 for e, _, _ in best.pieces})
    assert net.route(slow, locs, (d[0], d[1])).time_s > best.time_s
    assert np.isinf(closed.time[mid]) and np.isfinite(closed.raw_time[mid])
