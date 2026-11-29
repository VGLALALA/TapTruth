"""Rebuild data/chicago/streets.json from the grid files.

streets.json maps a street name to the house-number range it covers in each grid
cell, and findAddress() uses those ranges to decide which cells to fetch for a
search. The ranges were derived by tracking the low end from stnum1 and the high
end from stnum2, so a source row with a reversed or garbage stnum2 produced a
range whose low end exceeded its high end. 182 of 10,138 segments were inverted
that way. An inverted range can never contain anything, so the cell holding those
addresses was never selected and the lookup fell back to a neighbouring cell.

The grid files carry the authoritative numbers per row, so ranges are recomputed
from them here, expanding each abbreviated range top first (see expand_high).
The result is exact, tight, and never inverted. build_data.py has the same fix
for future rebuilds.

usage: python3 tools/rebuild_street_ranges.py data/chicago
"""
import json
import os
import sys


def expand_high(n1, n2):
    """Expand an abbreviated range top into a full house number.

    The inventory writes the end of a range as its trailing digits only, so
    (13510, 16) means 13510-13516. Taken literally the pair runs backwards and
    the range can never contain anything. Mirrors expandHigh() in app.js.
    """
    if not isinstance(n2, int):
        return n1
    if n2 >= n1:
        return n2
    hi = n1 - (n1 % (10 ** len(str(n2)))) + n2
    return hi if hi >= n1 else n1


def main(root):
    grid_dir = os.path.join(root, "grid")
    out_path = os.path.join(root, "streets.json")
    before = json.load(open(out_path, encoding="utf-8"))

    # street -> cell key -> [lo, hi]
    ranges = {}
    for fname in sorted(os.listdir(grid_dir)):
        if not fname.endswith(".json"):
            continue
        key = fname[:-5]
        with open(os.path.join(grid_dir, fname), encoding="utf-8") as fh:
            cell = json.load(fh)
        names = cell["s"]
        for row in cell["r"]:
            street_ref, n1, n2 = row[2], row[3], row[4]
            if not isinstance(street_ref, int) or n1 is None:
                continue  # intersections keep address text instead of an index
            name = names[street_ref]
            lo, hi = n1, expand_high(n1, n2)
            cur = ranges.setdefault(name, {}).get(key)
            if cur is None:
                ranges[name][key] = [lo, hi]
            else:
                cur[0] = min(cur[0], lo)
                cur[1] = max(cur[1], hi)

    after = {
        name: [[lo, hi, key] for key, (lo, hi) in sorted(cells.items())]
        for name, cells in sorted(ranges.items())
    }

    inverted_before = sum(1 for segs in before.values() for lo, hi, _ in segs if lo > hi)
    inverted_after = sum(1 for segs in after.values() for lo, hi, _ in segs if lo > hi)

    def span(d):
        return sum(hi - lo for segs in d.values() for lo, hi, _ in segs)

    with open(out_path, "w", encoding="utf-8") as fh:
        json.dump(after, fh, separators=(",", ":"))

    print(f"streets:  {len(before)} -> {len(after)}")
    print(f"segments: {sum(len(v) for v in before.values())} -> {sum(len(v) for v in after.values())}")
    print(f"inverted ranges: {inverted_before} -> {inverted_after}")
    print(f"total declared span: {span(before):,} -> {span(after):,} house numbers")
    print(f"bytes: {os.path.getsize(out_path) / 1024:.0f}K")
    return 1 if inverted_after else 0


if __name__ == "__main__":
    if len(sys.argv) != 2:
        sys.exit(__doc__)
    sys.exit(main(sys.argv[1]))
