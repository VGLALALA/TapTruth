"""Simplify an existing data/chicago/tracts.geojson in place.

build_data.py already simplifies when it rebuilds from the source dataset, but
that needs the raw CSVs and the source geojson. This script re-simplifies the
file that is already committed, so the saving does not depend on having the
source data to hand.

usage: python tools/simplify_tracts.py data/chicago/tracts.geojson
"""
import json
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from geometry import EPS_DEG, PRECISION, count_points, simplify_features_topology  # noqa: E402


def main(path):
    with open(path, encoding="utf-8") as fh:
        geo = json.load(fh)

    before_bytes = os.path.getsize(path)
    before_pts = sum(count_points(f["geometry"]) for f in geo["features"])

    geoms = simplify_features_topology(
        [f["geometry"] for f in geo["features"]], EPS_DEG, PRECISION)
    for f, geom in zip(geo["features"], geoms):
        f["geometry"] = geom

    after_pts = sum(count_points(f["geometry"]) for f in geo["features"])
    with open(path, "w", encoding="utf-8") as fh:
        json.dump(geo, fh, separators=(",", ":"))
    after_bytes = os.path.getsize(path)

    print(f"features:    {len(geo['features'])}")
    print(f"coordinates: {before_pts} -> {after_pts}  ({before_pts / max(after_pts, 1):.1f}x fewer)")
    print(f"bytes:       {before_bytes / 1024:.0f}K -> {after_bytes / 1024:.0f}K "
          f"({before_bytes / max(after_bytes, 1):.1f}x smaller)")


if __name__ == "__main__":
    if len(sys.argv) != 2:
        sys.exit(__doc__)
    main(sys.argv[1])
