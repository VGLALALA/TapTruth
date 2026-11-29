"""Validate the published data files in data/chicago.

Catches the ways a rebuild can go wrong without anyone noticing: a cell listed
but not written, a street pointing at a missing cell, counts that no longer add
up, or tract geometry that is no longer a legal closed ring.

usage: python3 tools/check_data.py data/chicago
"""
import json
import os
import sys

CLASS_CODES = {"L", "GRR", "U", "NL"}
PART_CODES = {"L", "U", "UNL", "C", "GRR", "G", "O", "NL", ""}
ROW_LEN = 10


def load(path):
    with open(path, encoding="utf-8") as fh:
        return json.load(fh)


def main(root):
    errors = []
    note = []

    summary = load(os.path.join(root, "summary.json"))
    cells = load(os.path.join(root, "cells.json"))
    streets = load(os.path.join(root, "streets.json"))
    tracts = load(os.path.join(root, "tracts.geojson"))

    # --- summary ---
    counted = sum(summary["counts"].values())
    if counted != summary["total"]:
        errors.append(f"summary.total is {summary['total']} but its counts sum to {counted}")
    unknown_codes = set(summary["counts"]) - CLASS_CODES
    if unknown_codes:
        errors.append(f"summary.counts has unexpected class codes: {sorted(unknown_codes)}")
    note.append(f"summary: {summary['total']:,} service lines")

    # --- cells vs the grid directory ---
    grid_dir = os.path.join(root, "grid")
    on_disk = {f[:-5] for f in os.listdir(grid_dir) if f.endswith(".json")}
    listed = set(cells)
    missing = listed - on_disk
    orphan = on_disk - listed
    if missing:
        errors.append(f"{len(missing)} cells listed in cells.json have no grid file, e.g. {sorted(missing)[:5]}")
    if orphan:
        errors.append(f"{len(orphan)} grid files are not listed in cells.json, e.g. {sorted(orphan)[:5]}")
    note.append(f"grid: {len(on_disk)} cell files")

    # --- grid rows ---
    rows_seen = 0
    bad_rows = 0
    bad_class = set()
    bad_part = set()
    for key in sorted(on_disk):
        cell = load(os.path.join(grid_dir, key + ".json"))
        names = cell["s"]
        for row in cell["r"]:
            rows_seen += 1
            if len(row) != ROW_LEN:
                bad_rows += 1
                continue
            lat, lng, street, _n1, _n2, _zip_, cls, g, p, c = row
            if not (41.0 < lat < 43.0 and -89.0 < lng < -87.0):
                bad_rows += 1
            if isinstance(street, int) and not (0 <= street < len(names)):
                bad_rows += 1
            if cls not in CLASS_CODES:
                bad_class.add(cls)
            for code in (g, p, c):
                if code not in PART_CODES:
                    bad_part.add(code)
    if bad_rows:
        errors.append(f"{bad_rows} grid rows are malformed (arity, coordinates or street index)")
    if bad_class:
        errors.append(f"grid rows carry unknown classification codes: {sorted(bad_class)}")
    if bad_part:
        errors.append(f"grid rows carry unknown component codes: {sorted(bad_part)}")
    if rows_seen != summary["total"]:
        errors.append(f"grid holds {rows_seen:,} rows but summary.total says {summary['total']:,}")
    note.append(f"grid rows: {rows_seen:,}")

    # --- streets point at real cells ---
    bad_refs = 0
    seg_count = 0
    for name, segs in streets.items():
        for seg in segs:
            seg_count += 1
            if len(seg) != 3:
                bad_refs += 1
                continue
            lo, hi, key = seg
            if key not in listed:
                bad_refs += 1
            if not isinstance(lo, int) or not isinstance(hi, int) or lo > hi:
                bad_refs += 1
    if bad_refs:
        errors.append(f"{bad_refs} street segments are malformed or point at a missing cell")
    note.append(f"streets: {len(streets)} names, {seg_count} segments")

    # --- tract geometry ---
    open_rings = short_rings = 0
    tract_pts = 0
    for f in tracts["features"]:
        props = f["properties"]
        for field in ("geoid", "L", "GRR", "U", "NL", "total"):
            if field not in props:
                errors.append(f"tract {props.get('geoid', '?')} is missing {field}")
                break
        else:
            parts = props["L"] + props["GRR"] + props["U"] + props["NL"]
            if parts != props["total"]:
                errors.append(f"tract {props['geoid']}: parts sum to {parts} but total is {props['total']}")
        geom = f["geometry"]
        polys = [geom["coordinates"]] if geom["type"] == "Polygon" else geom["coordinates"]
        for poly in polys:
            for ring in poly:
                tract_pts += len(ring)
                if ring[0] != ring[-1]:
                    open_rings += 1
                if len(ring) < 4:
                    short_rings += 1
    if open_rings:
        errors.append(f"{open_rings} tract rings are not closed")
    if short_rings:
        errors.append(f"{short_rings} tract rings have fewer than 4 points")
    note.append(f"tracts: {len(tracts['features'])} features, {tract_pts:,} coordinates")

    for line in note:
        print(f"  {line}")
    if errors:
        print("\nFAILED:")
        for e in errors:
            print(f"  - {e}")
        return 1
    print("\nAll data checks passed.")
    return 0


if __name__ == "__main__":
    if len(sys.argv) != 2:
        sys.exit(__doc__)
    sys.exit(main(sys.argv[1]))
