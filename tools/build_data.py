"""Pack the Chicago 2025 service line inventory (Inside Climate News processed CSVs)
into small grid-cell JSON files a static site can load on demand.

usage: python -I build_data.py <raw_dir> <out_dir>
"""
import csv, json, math, os, sys
from collections import Counter, defaultdict

raw, out = sys.argv[1], sys.argv[2]
CELL = 100  # cells are 0.01 degrees

grid_dir = os.path.join(out, "grid")
os.makedirs(grid_dir, exist_ok=True)

cells = defaultdict(lambda: {"streets": {}, "rows": []})
street_index = defaultdict(lambda: defaultdict(lambda: [math.inf, -math.inf]))  # street -> cell -> [min,max]
counts = Counter()
comp_codes = Counter()
skipped = 0


def num(s):
    try:
        return int(float(s))
    except (TypeError, ValueError):
        return None


for name in ("service_lines1.csv", "service_lines2.csv"):
    with open(os.path.join(raw, name), newline="", encoding="utf-8") as fh:
        for row in csv.DictReader(fh):
            try:
                lat, lng = float(row["lat"]), float(row["long"])
            except (TypeError, ValueError):
                skipped += 1
                continue
            cls = row["classification_for_entire_service_line"].strip()
            counts[cls] += 1
            g, p, c = (row["gooseneck_pigtail"].strip(), row["pws_owned_service_line_material"].strip(),
                       row["customer_side_service_line_material"].strip())
            comp_codes.update([g, p, c])
            key = f"{math.floor(lat * CELL)}_{math.floor(lng * CELL)}"
            cell = cells[key]
            n1, n2 = num(row["stnum1"]), num(row["stnum2"])
            is_int = row["is_intersection"].strip().upper() == "TRUE"
            addr = row["full_address"].split(",")[0].strip()
            zip_ = row["zip"].strip()
            if not is_int and n1 is not None and row["stname"].strip():
                street = " ".join(x for x in (row["stdir"].strip(), row["stname"].strip(), row["sttype"].strip()) if x)
                si = cell["streets"].setdefault(street, len(cell["streets"]))
                hi = n2 if n2 is not None else n1
                rng = street_index[street][key]
                rng[0], rng[1] = min(rng[0], n1), max(rng[1], hi)
                # [lat, lng, streetIdx, n1, n2, zip, cls, goose, pws, cust]
                cell["rows"].append([round(lat, 5), round(lng, 5), si, n1, n2 if n2 != n1 else None, zip_, cls, g, p, c])
            else:
                # intersections / unparsed: keep the address text instead of a street index
                cell["rows"].append([round(lat, 5), round(lng, 5), addr, None, None, zip_, cls, g, p, c])

for key, cell in cells.items():
    streets = [s for s, _ in sorted(cell["streets"].items(), key=lambda kv: kv[1])]
    with open(os.path.join(grid_dir, key + ".json"), "w", encoding="utf-8") as fh:
        json.dump({"s": streets, "r": cell["rows"]}, fh, separators=(",", ":"))

with open(os.path.join(out, "cells.json"), "w", encoding="utf-8") as fh:
    json.dump(sorted(cells), fh, separators=(",", ":"))

streets_out = {s: [[lo, hi, k] for k, (lo, hi) in sorted(cs.items())] for s, cs in street_index.items()}
with open(os.path.join(out, "streets.json"), "w", encoding="utf-8") as fh:
    json.dump(streets_out, fh, separators=(",", ":"))

# Tracts: keep counts only, round coordinates to ~1 m.
with open(os.path.join(raw, "chicago_tracts_filled.geojson"), encoding="utf-8") as fh:
    tracts = json.load(fh)


def rnd(coords):
    if isinstance(coords[0], (int, float)):
        return [round(coords[0], 5), round(coords[1], 5)]
    return [rnd(c) for c in coords]


feats = []
for f in tracts["features"]:
    pr = f["properties"]
    total = pr.get("total") or 0
    feats.append({"type": "Feature", "geometry": {"type": f["geometry"]["type"], "coordinates": rnd(f["geometry"]["coordinates"])},
                  "properties": {"geoid": pr.get("geoid"), "L": pr.get("L") or 0, "GRR": pr.get("GRR") or 0,
                                 "U": pr.get("U") or 0, "NL": pr.get("NL") or 0, "total": total}})
with open(os.path.join(out, "tracts.geojson"), "w", encoding="utf-8") as fh:
    json.dump({"type": "FeatureCollection", "features": feats}, fh, separators=(",", ":"))

summary = {"source": "City of Chicago 2025 water service line inventory (submitted to Illinois EPA, April 2025), "
                     "parsed and geocoded by Inside Climate News / Grist / WBEZ",
           "source_url": "https://github.com/InsideClimateNews/2025-08-chicago-lead-service-lines",
           "cell": 1 / CELL, "total": sum(counts.values()), "counts": counts}
with open(os.path.join(out, "summary.json"), "w", encoding="utf-8") as fh:
    json.dump(summary, fh, indent=1)

sizes = sorted(len(c["rows"]) for c in cells.values())
print("rows by class:", dict(counts), "skipped:", skipped)
print("component codes:", dict(comp_codes))
print("cells:", len(cells), "rows/cell median:", sizes[len(sizes) // 2], "max:", sizes[-1])
print("streets:", len(streets_out), "tract props sample:", list(tracts["features"][0]["properties"].keys())[:12])
