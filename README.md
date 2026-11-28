# 💧 TapTruth

Know what's in your tap. A hackathon prototype that helps people find out if a lead pipe brings water into their home.

**UN SDG target 6.1:** safe and affordable drinking water for all.

## Features
1. **Address lookup**: search an address and see its service line material on a map (lead / galvanized / unknown / copper).
2. **Pipe check**: upload a photo and answer the scratch and magnet tests to identify your pipe.
3. **What to do**: testing, filters, flushing, and replacement funding.

## Run it
No build step. Serve the folder and open it in a browser:

```bash
python3 -m http.server 8000
```

Then go to http://localhost:8000

## Next steps
- Load a real city inventory into `data/service_lines.json`
- Add an AI image model for the photo check (hook point in `app.js`)
- Let users submit pipe results to fill in "unknown" addresses
