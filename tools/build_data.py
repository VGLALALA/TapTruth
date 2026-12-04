"""Pack the Chicago 2025 service line inventory (Inside Climate News processed CSVs)
into small grid-cell JSON files a static site can load on demand.

usage: python -I tools/build_data.py <raw_dir> <out_dir>
"""

from __future__ import annotations

import csv
import json
import math
import os
import sys
from collections import Counter, defaultdict

CELL = 100  # cells are 0.01 degrees


def num(s: object) -> int | None:
    try:
        val = float(s)  # type: ignore[arg-type]
    except (TypeError, ValueError):
        return None
    if not math.isfinite(val):
        return None
    return int(val)


def rnd(coords: list) -> list:
    if not coords:
        return []
    if isinstance(coords[0], (int, float)):
        return [round(coords[0], 5), round(coords[1], 5)]
    return [rnd(c) for c in coords]


def _text(row: dict[str, str | None], key: str) -> str:
    return (row.get(key) or "").strip()


def build_data(raw: str, out: str) -> dict:
    grid_dir = os.path.join(out, "grid")
    os.makedirs(grid_dir, exist_ok=True)

    cells: dict[str, dict] = defaultdict(lambda: {"streets": {}, "rows": []})
    street_index: dict[str, dict[str, list[float]]] = defaultdict(
        lambda: defaultdict(lambda: [math.inf, -math.inf])
    )
    counts: Counter[str] = Counter()
    comp_codes: Counter[str] = Counter()
    skipped = 0

    for name in ("service_lines1.csv", "service_lines2.csv"):
        with open(os.path.join(raw, name), newline="", encoding="utf-8") as fh:
            for row in csv.DictReader(fh):
                try:
                    lat = float(row.get("lat") or "")
                    lng = float(row.get("long") or "")
                except (TypeError, ValueError):
                    skipped += 1
                    continue
                if not (math.isfinite(lat) and math.isfinite(lng)):
                    skipped += 1
                    continue

                cls = _text(row, "classification_for_entire_service_line")
                counts[cls] += 1
                g = _text(row, "gooseneck_pigtail")
                p = _text(row, "pws_owned_service_line_material")
                c = _text(row, "customer_side_service_line_material")
                comp_codes.update([g, p, c])

                key = f"{math.floor(lat * CELL)}_{math.floor(lng * CELL)}"
                cell = cells[key]
                n1, n2 = num(row.get("stnum1")), num(row.get("stnum2"))
                if n1 is not None and n2 is not None and n2 < n1:
                    n1, n2 = n2, n1
                is_int = _text(row, "is_intersection").upper() == "TRUE"
                addr = _text(row, "full_address").split(",")[0].strip()
                zip_ = _text(row, "zip")
                stname = _text(row, "stname")

                if not is_int and n1 is not None and stname:
                    street = " ".join(
                        x
                        for x in (_text(row, "stdir"), stname, _text(row, "sttype"))
                        if x
                    )
                    si = cell["streets"].setdefault(street, len(cell["streets"]))
                    hi = n2 if n2 is not None else n1
                    rng = street_index[street][key]
                    rng[0], rng[1] = min(rng[0], n1), max(rng[1], hi)
                    # [lat, lng, streetIdx, n1, n2, zip, cls, goose, pws, cust]
                    cell["rows"].append(
                        [
                            round(lat, 5),
                            round(lng, 5),
                            si,
                            n1,
                            n2 if n2 != n1 else None,
                            zip_,
                            cls,
                            g,
                            p,
                            c,
                        ]
                    )
                else:
                    # intersections / unparsed: keep the address text instead of a street index
                    cell["rows"].append(
                        [
                            round(lat, 5),
                            round(lng, 5),
                            addr,
                            None,
                            None,
                            zip_,
                            cls,
                            g,
                            p,
                            c,
                        ]
                    )

    for key, cell in cells.items():
        streets = [s for s, _ in sorted(cell["streets"].items(), key=lambda kv: kv[1])]
        with open(os.path.join(grid_dir, key + ".json"), "w", encoding="utf-8") as fh:
            json.dump({"s": streets, "r": cell["rows"]}, fh, separators=(",", ":"))

    with open(os.path.join(out, "cells.json"), "w", encoding="utf-8") as fh:
        json.dump(sorted(cells), fh, separators=(",", ":"))

    streets_out = {
        s: [[lo, hi, k] for k, (lo, hi) in sorted(cs.items())]
        for s, cs in street_index.items()
    }
    with open(os.path.join(out, "streets.json"), "w", encoding="utf-8") as fh:
        json.dump(streets_out, fh, separators=(",", ":"))

    # Tracts: keep counts only, round coordinates to ~1 m.
    with open(
        os.path.join(raw, "chicago_tracts_filled.geojson"), encoding="utf-8"
    ) as fh:
        tracts = json.load(fh)

    feats = []
    for f in tracts.get("features", []):
        geom = f.get("geometry")
        if not geom:
            continue
        pr = f.get("properties") or {}
        total = pr.get("total") or 0
        feats.append(
            {
                "type": "Feature",
                "geometry": {
                    "type": geom["type"],
                    "coordinates": rnd(geom.get("coordinates") or []),
                },
                "properties": {
                    "geoid": pr.get("geoid"),
                    "L": pr.get("L") or 0,
                    "GRR": pr.get("GRR") or 0,
                    "U": pr.get("U") or 0,
                    "NL": pr.get("NL") or 0,
                    "total": total,
                },
            }
        )
    with open(os.path.join(out, "tracts.geojson"), "w", encoding="utf-8") as fh:
        json.dump(
            {"type": "FeatureCollection", "features": feats}, fh, separators=(",", ":")
        )

    summary = {
        "source": (
            "City of Chicago 2025 water service line inventory "
            "(submitted to Illinois EPA, April 2025), "
            "parsed and geocoded by Inside Climate News / Grist / WBEZ"
        ),
        "source_url": "https://github.com/InsideClimateNews/2025-08-chicago-lead-service-lines",
        "cell": 1 / CELL,
        "total": sum(counts.values()),
        "counts": dict(counts),
    }
    with open(os.path.join(out, "summary.json"), "w", encoding="utf-8") as fh:
        json.dump(summary, fh, indent=1)

    sizes = sorted(len(c["rows"]) for c in cells.values())
    median_size = sizes[len(sizes) // 2] if sizes else 0
    max_size = sizes[-1] if sizes else 0
    tract_props = (
        list((tracts["features"][0].get("properties") or {}).keys())[:12]
        if tracts.get("features")
        else []
    )
    print("rows by class:", dict(counts), "skipped:", skipped)
    print("component codes:", dict(comp_codes))
    print("cells:", len(cells), "rows/cell median:", median_size, "max:", max_size)
    print("streets:", len(streets_out), "tract props sample:", tract_props)
    return summary


def main(argv: list[str] | None = None) -> int:
    args = sys.argv[1:] if argv is None else argv
    if len(args) != 2:
        print(
            "usage: python -I tools/build_data.py <raw_dir> <out_dir>", file=sys.stderr
        )
        return 2
    build_data(args[0], args[1])
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
