<h1 align="center">💧 TapTruth</h1>

<p align="center"><strong>What kind of pipe brings water into your home?</strong><br>
Explore Chicago’s service line inventory, check an exposed pipe, and find out what to do next.</p>

<p align="center"><a href="https://taptruth.vercel.app"><strong>Explore the Chicago map ↗</strong></a> &nbsp; · &nbsp; <a href="https://taptruth-app.vercel.app"><strong>Try the mobile app ↗</strong></a></p>

## From Chicago to your front door

Start with the citywide map to see how pipe materials vary across neighborhoods. Then search a street address or drop a pin to read the city’s record for a home.

<p align="center">
  <img src="docs/screenshots/02-citywide-map.jpg" width="49%" alt="Chicago service line materials by census tract">
  <img src="docs/screenshots/03-address-search.jpg" width="49%" alt="Street address selected on the map with its service line record">
</p>

**Have an exposed pipe?** Add a photo and enter your scratch and magnet test results to narrow down the material. The site also covers water testing, filters, flushing, and replacement funding.

## Keep a check on your phone

Try the companion app with one of 30 fictional homes. Open a record, read the material listed for each pipe segment, and save a note. Open **My checks** to find it again, even after closing the browser.

<p align="center"><a href="mobile/README.md"><img src="docs/screenshots/app-01-check-save-find.jpg" width="85%" alt="Mobile app showing a sample home's record, a saved note, and the My checks list"></a></p>

## Run locally

Serve the repository root with Python. Both apps run directly in the browser.

```bash
python3 -m http.server 8000
```

[Open the map locally](http://localhost:8000) · [Open the mobile app locally](http://localhost:8000/mobile/)

## Behind the map

The map draws on **491,684 service lines** in Chicago’s 2025 inventory, submitted to the Illinois EPA in April 2025. Inside Climate News, Grist, and WBEZ parsed and geocoded the records. The inventory can contain gaps, errors, and duplicates. Chicago treats lines recorded as “unknown” as suspected lead. [Explore the source data](https://github.com/InsideClimateNews/2025-08-chicago-lead-service-lines)

<details>
<summary><strong>Data files and rebuild instructions</strong></summary>

The map loads records from <code>data/chicago/</code> as you navigate.

| File | What it contains |
| --- | --- |
| `grid/<lat*100>_<lng*100>.json` | Service lines grouped into 0.01° cells |
| `streets.json` | Street names and house-number ranges for address search |
| `tracts.geojson` | Material counts by census tract |
| `summary.json` and `cells.json` | Citywide totals and the list of map cells |

Place `service_lines1.csv`, `service_lines2.csv`, and `chicago_tracts_filled.geojson` from the source dataset in one folder. From the repository root, run the following command with that folder’s path.

```bash
python tools/build_data.py /path/to/source-data data/chicago
```

The original 12-address demo is archived in `data/service_lines.json`.

</details>

<details>
<summary><strong>Planned features</strong></summary>

- Add image recognition to the guided pipe check.
- Let residents submit pipe observations for addresses with unknown materials.

</details>

---

TapTruth is a hackathon project supporting **UN Sustainable Development Goal 6.1** — safe and affordable drinking water for all.
