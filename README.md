# 💧 TapTruth

Know what's in your tap. A hackathon prototype that helps people find out if a lead pipe brings water into their home.

**UN SDG target 6.1:** safe and affordable drinking water for all.

[Explore the Chicago map](https://taptruth.vercel.app) · [Try the mobile app](https://taptruth-app.vercel.app)

## Screenshots

The citywide map shows how service line materials vary across Chicago. Search an address to see what the inventory records for an individual home.

| Citywide map | Address lookup |
| --- | --- |
| ![Chicago map showing service line materials by census tract](docs/screenshots/02-citywide-map.jpg) | ![Chicago address search with a service line result on the map](docs/screenshots/03-address-search.jpg) |

The [companion mobile app](mobile/README.md) uses 30 fictional homes so you can practice reading a record, adding a note, and retrieving a saved check on your phone.

![Mobile app walkthrough showing how to check a sample home, save the result, and find it again](docs/screenshots/app-01-check-save-find.jpg)

## Features
1. **Address lookup**: search an address and see its service line material on a map (lead / galvanized / unknown / copper).
2. **Pipe check**: upload a photo and answer the scratch and magnet tests to identify your pipe.
3. **What to do**: testing, filters, flushing, and replacement funding.

## Run it
No build step. Serve the folder and open it in a browser:

```bash
python3 -m http.server 8000
```

Open http://localhost:8000 for the Chicago map or http://localhost:8000/mobile/ for the sample app.

## Data
The map uses the **City of Chicago 2025 water service line inventory** (491,684 service lines, submitted to the
Illinois EPA in April 2025), parsed and geocoded by Inside Climate News, Grist and WBEZ:
https://github.com/InsideClimateNews/2025-08-chicago-lead-service-lines

`tools/build_data.py` packs their `processed_data/service_lines1.csv`, `service_lines2.csv` and
`chicago_tracts_filled.geojson` into `data/chicago/`:

- `grid/<lat*100>_<lng*100>.json`: service lines in 0.01° cells, loaded only for the area being viewed
- `streets.json`: street name → house-number range per cell, for address search
- `tracts.geojson`: lead / galvanized / suspected-lead / not-lead counts per census tract
- `summary.json`, `cells.json`: citywide totals and the list of cells

To rebuild (for example, when a newer inventory is published):

```bash
python tools/build_data.py <folder with the downloaded CSVs + geojson> data/chicago
```

The city's data is incomplete and may contain errors and duplicates. "Unknown" lines are treated by the city as
suspected lead. `data/service_lines.json` is the old 12-address demo file and is no longer used.

## Next steps
- Add an AI image model for the photo check (hook point in `app.js`)
- Let users submit pipe results to fill in "unknown" addresses
