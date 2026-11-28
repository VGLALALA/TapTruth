# TapTruth mobile app (sample mode)

A phone app for UN SDG target 6.1 (safe drinking water). It checks a home's water service line, runs a
two-question pipe test, and saves results on the phone. **Sample data only:** 30 fictional homes, no accounts,
no real or private data, no backend and no secret keys.

- App: https://taptruth-app.vercel.app
- Website (explains the service, links here): https://taptruth.vercel.app

## Try it (about 1 minute, on any phone browser)

1. Open the app and tap **Load sample records**.
2. Tap a home, for example **1200 W Sample St**. You'll see the overall status and all three pipe parts.
3. Add a note and tap **Save to My checks**.
4. Open **My checks** and tap the saved check to retrieve it. It survives closing the browser.
5. Optional: **Pipe test** tab → answer two questions → save.

Test tools are on the **About** screen: "Make saving fail" (to see the error and retry) and "Reset the app".

## Tests (run Nov 28, 2026, Chrome, 375×812 phone viewport, against the local build)

| Test | Input | Expected | Observed |
|---|---|---|---|
| Normal | Load samples → S-0001 → note → Save → My checks → open | Saved check shows result, 3 parts, record date, note; survives reload | As expected; note and data present after full reload |
| Missing data | Open S-0009 (city side `null`, classification `null`) | Missing values stay unknown and are flagged; nothing filled in | "Classification not recorded"; 2 "Missing data" notes; year built "Unknown" |
| Failure (save) | About → Make saving fail → S-0030 → note → Save | "Not saved" error, draft and note kept, retry offered, nothing stored | Error shown, note kept, button "Try saving again", stored count unchanged (1); retry after switching off saved (2) |
| Duplicate | Open S-0011 and S-0012 (same address, two spellings) | Linked both ways, both originals kept | Each links to the other; both remain in the list |
| Outdated | Open S-0010 (2016) | Date shown, flagged "may be outdated" | Flagged with date; S-0024 (2018) and S-0012 (2023) also flagged |
| Unrecognized value | Open S-0029 (`"PVC?"`) | Not guessed, shown as unknown, flagged | Flagged "Unrecognized value", treated as unknown |
| Conflict | Open S-0030 (parts all copper, classification lead) | Both shown, conflict flagged | Flagged "Record conflict" with both values |
| Form validation | Pipe test → submit with no answers | Error naming what's missing | "Answer both questions" with both reasons |

## Accessibility and connection

- Real buttons, links, labels and fieldsets; visible focus ring; skip link; results announced with `aria-live`.
- Every icon has a text label next to it. Colours are paired with words (never colour alone).
- Works at 320 px wide; light and dark mode follow the phone setting.
- Offline: a service worker caches the app and sample data; an offline banner appears, and saved checks still work.
- If loading fails, the app says so and offers **Try again**. If saving fails, it says so, keeps the draft and offers a retry.

## Files

`index.html`, `app.css`, `app.js` (all logic), `sw.js` (offline), `data/sample-records.json` (30 fictional records),
`DATA-DICTIONARY.md` (fields, allowed values, missing/duplicate/outdated rules).
