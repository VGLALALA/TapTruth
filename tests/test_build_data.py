"""Unit and logic tests for tools/build_data.py and sample dataset integrity."""

from __future__ import annotations

import csv
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "tools"))

import build_data  # noqa: E402

CSV_HEADERS = [
    "lat",
    "long",
    "classification_for_entire_service_line",
    "gooseneck_pigtail",
    "pws_owned_service_line_material",
    "customer_side_service_line_material",
    "stnum1",
    "stnum2",
    "is_intersection",
    "full_address",
    "zip",
    "stdir",
    "stname",
    "sttype",
]


def _write_csv(path: Path, rows: list[dict[str, str]]) -> None:
    with path.open("w", newline="", encoding="utf-8") as fh:
        writer = csv.DictWriter(fh, fieldnames=CSV_HEADERS)
        writer.writeheader()
        for row in rows:
            full = {k: "" for k in CSV_HEADERS}
            full.update(row)
            writer.writerow(full)


def test_num_rejects_non_finite_and_invalid() -> None:
    assert build_data.num("1200") == 1200
    assert build_data.num("1200.0") == 1200
    assert build_data.num("") is None
    assert build_data.num(None) is None
    assert build_data.num("nan") is None
    assert build_data.num("inf") is None
    assert build_data.num("-inf") is None


def test_rnd_handles_nested_and_empty_coords() -> None:
    assert build_data.rnd([]) == []
    assert build_data.rnd([-87.6298123, 41.8781136]) == [-87.62981, 41.87811]
    assert build_data.rnd([[[-87.6298123, 41.8781136]]]) == [[[-87.62981, 41.87811]]]


def test_build_data_handles_edge_cases(tmp_path: Path) -> None:
    raw_dir = tmp_path / "raw"
    out_dir = tmp_path / "out"
    raw_dir.mkdir()

    _write_csv(
        raw_dir / "service_lines1.csv",
        [
            # Normal row with reversed house-number range (1204..1200 -> 1200..1204)
            {
                "lat": "41.881234",
                "long": "-87.651234",
                "classification_for_entire_service_line": "L",
                "gooseneck_pigtail": "L",
                "pws_owned_service_line_material": "L",
                "customer_side_service_line_material": "C",
                "stnum1": "1204",
                "stnum2": "1200",
                "is_intersection": "FALSE",
                "full_address": "1200 W MADISON ST, CHICAGO, IL",
                "zip": "60607",
                "stdir": "W",
                "stname": "MADISON",
                "sttype": "ST",
            },
            # Non-finite coordinates must be skipped without crashing
            {
                "lat": "NaN",
                "long": "-87.65",
                "classification_for_entire_service_line": "U",
            },
            {
                "lat": "inf",
                "long": "-87.65",
                "classification_for_entire_service_line": "U",
            },
        ],
    )
    _write_csv(
        raw_dir / "service_lines2.csv",
        [
            # Intersection row
            {
                "lat": "41.882",
                "long": "-87.652",
                "classification_for_entire_service_line": "U",
                "gooseneck_pigtail": "U",
                "pws_owned_service_line_material": "U",
                "customer_side_service_line_material": "U",
                "is_intersection": "TRUE",
                "full_address": "W MADISON ST & N RACINE AVE, CHICAGO, IL",
                "zip": "60607",
            },
        ],
    )

    tracts_geo = {
        "type": "FeatureCollection",
        "features": [
            {
                "type": "Feature",
                "geometry": None,
                "properties": {"geoid": "null-geom", "total": 0},
            },
            {
                "type": "Feature",
                "geometry": {
                    "type": "Polygon",
                    "coordinates": [[[-87.651234, 41.881234], [-87.65, 41.88]]],
                },
                "properties": {
                    "geoid": "1703101",
                    "L": 1,
                    "GRR": 0,
                    "U": 1,
                    "NL": 0,
                    "total": 2,
                },
            },
        ],
    }
    (raw_dir / "chicago_tracts_filled.geojson").write_text(
        json.dumps(tracts_geo), encoding="utf-8"
    )

    summary = build_data.build_data(str(raw_dir), str(out_dir))
    assert summary["total"] == 2
    assert summary["counts"] == {"L": 1, "U": 1}

    streets = json.loads((out_dir / "streets.json").read_text(encoding="utf-8"))
    lo, hi, cell_key = streets["W MADISON ST"][0]
    assert lo == 1200
    assert hi == 1204

    grid = json.loads(
        (out_dir / "grid" / f"{cell_key}.json").read_text(encoding="utf-8")
    )
    row = grid["r"][0]
    assert row[3] == 1200 and row[4] == 1204

    out_tracts = json.loads((out_dir / "tracts.geojson").read_text(encoding="utf-8"))
    assert len(out_tracts["features"]) == 1
    assert out_tracts["features"][0]["properties"]["geoid"] == "1703101"


def test_build_data_empty_inputs_do_not_crash(tmp_path: Path) -> None:
    raw_dir = tmp_path / "raw"
    out_dir = tmp_path / "out"
    raw_dir.mkdir()
    _write_csv(raw_dir / "service_lines1.csv", [])
    _write_csv(raw_dir / "service_lines2.csv", [])
    (raw_dir / "chicago_tracts_filled.geojson").write_text(
        json.dumps({"type": "FeatureCollection", "features": []}),
        encoding="utf-8",
    )

    summary = build_data.build_data(str(raw_dir), str(out_dir))
    assert summary["total"] == 0


def test_sample_records_json_valid() -> None:
    sample_path = ROOT / "mobile" / "data" / "sample-records.json"
    data = json.loads(sample_path.read_text(encoding="utf-8"))
    assert data["sample"] is True
    assert len(data["records"]) == 30
    ids = [r["record_id"] for r in data["records"]]
    assert len(ids) == len(set(ids))
