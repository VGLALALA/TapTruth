# TapTruth app: data dictionary

File: `data/sample-records.json`. **Sample data only.** All 30 records, addresses and neighbourhoods are fictional.
Locale `en-US`; dates are calendar dates; saved times are stored in ISO 8601 UTC and shown in `America/Chicago` (CT).
No currency is used.

## Service line record

| Field | Type | Unit | Required | Allowed values | When missing | Source |
|---|---|---|---|---|---|---|
| `record_id` | text | — | yes | `S-` + 4 digits, kept as text | Record is rejected (not shown) | Fictional |
| `address` | text | — | yes | Any street address | Record is rejected (not shown) | Fictional |
| `area` | text | — | no | Fictional neighbourhood name | Shown as "Area not recorded" | Fictional |
| `year_built` | integer | year | no | 1800–2026 | Shown as "Year built: unknown" (never 0) | Fictional |
| `city_side` | text (enum) | — | no | `lead`, `galvanized_replace`, `galvanized`, `copper`, `iron_transite`, `not_lead`, `unknown` | `null` or missing key = **unknown**, flagged "not recorded" | Fictional |
| `gooseneck` | text (enum) | — | no | same as `city_side` | same as `city_side` | Fictional |
| `customer_side` | text (enum) | — | no | same as `city_side` | same as `city_side` | Fictional |
| `classification` | text (enum) | — | no | `lead`, `galvanized_replace`, `suspected_lead`, `not_lead` | Shown as "Classification not recorded"; the app does **not** fill it in | Fictional |
| `record_date` | date | YYYY-MM-DD | no | A past date | Shown as "Record date unknown"; never treated as current | Fictional |
| `duplicate_group` | text | — | no | `D-` + 2 digits | Not linked to other records | Fictional |

### Rules the app applies

- **Unknown stays unknown.** `null`, a missing key, an empty string and the word `unknown` all mean unknown, never
  "not lead". Unknown parts are shown as "Unknown".
- **Unrecognized values** (for example `"PVC?"`) are not guessed. They are shown as "Unrecognized value" and the record
  is flagged.
- **Conflicts.** The expected classification is worked out from the three parts: any `lead` → lead; otherwise any
  `galvanized_replace` → galvanized (replace); otherwise any unknown → suspected lead; otherwise not lead. If the
  record's own `classification` disagrees, the app shows both and flags the conflict. It does not overwrite the record.
- **Duplicates.** Records that share a `duplicate_group` are linked to each other. Both originals are kept and shown.
- **Outdated.** A `record_date` more than 3 years before today is flagged "may be outdated", with its date shown.

## Saved check (stored on the phone in `localStorage`, key `taptruth.checks.v1`)

| Field | Type | Unit | Required | Allowed values | When missing | Source |
|---|---|---|---|---|---|---|
| `id` | text | — | yes | Random ID | Generated at save time | App |
| `kind` | text (enum) | — | yes | `record` (home lookup) or `pipe_test` | — | App |
| `saved_at` | datetime | ISO 8601, UTC | yes | — | — | Phone clock |
| `record_id` | text | — | for `record` | A sample `record_id` | `null` for pipe tests | Sample data |
| `address` | text | — | no | Address, or what the user typed for a pipe test | "No address given" | Sample data or user |
| `result` | text (enum) | — | yes | Record: a `classification` or `unknown`. Pipe test: `likely_lead`, `likely_galvanized`, `likely_copper`, `not_sure` | — | App |
| `answers` | object | — | for `pipe_test` | `scratch`: `silver`/`copper`/`gray`; `magnet`: `yes`/`no` | — | User |
| `flags` | list of text | — | yes | `missing`, `unrecognized`, `conflict`, `duplicate`, `outdated`, `date_unknown` | Empty list | App |
| `note` | text | characters | no | Up to 280 characters | Empty | User |
| `sample` | boolean | — | yes | `true` | — | App |
