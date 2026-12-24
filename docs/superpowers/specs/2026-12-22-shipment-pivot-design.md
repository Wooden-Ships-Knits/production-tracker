# Shipment: the shipment pivot as its own screen, from wholesale-dashboard, the Shopify list and the tracker

The user, 2026-12-22: "tambahkan sidebar "Shipment" berisi data yang aku tempel", with a picture of an Excel
pivot (update 22/12/26): rows Actual ship › SO # › Payment Status (SY, PREPRODUCE), columns LINE (ASTIN, DEV,
IMA, PARWATI, RINCE, RUPI, SELMA, SRI, ST5, VERA) × Sum of COMPLETE / Sum of WIP, then Total Sum of COMPLETE,
Total Sum of WIP and GRAND TOTAL, a total row per ship date and a Grand Total row.

Decisions (asked one by one):

- **A better look than the pivot**: "aku ingin buatkan tampilan datanya di rework lebih bagus lagi". Of three
  mockups (A: summary + line matrix, B: per ship date with one row per SO, C: a card per line) the user chose
  **A**.
- **Who**: admin and Gudang ST5 (`warehouse`), not leaders.
- **WH0 rows**: "untuk wh0 datanya diambil dari wholesale dashboard bagian paid open order yang dipilih oleh
  ppic"; "yang tampil disitu udah yang dipilih ppic": the orders Paid Open Orders shows (not excluded by PPIC,
  Start ship in its default window, `rules.paid_window`). Ship date = the dashboard's **ship by**. The status
  column was first the SO's Order type (Salesforce `type__c`), but every paid open SO is Season Opening Order;
  since 2026-12-23 it is each job's kanban **STOCK?** ("untuk sekarang pakai STOCK? tapi di masa depan itu bakal
  akan diotomasikan"): ASAP… → ASAP, PRE PRODUCE… → PREPRODUCE, empty → WH0, anything else as written; an SO
  whose jobs say both is a row per status; its units no job covers take its one status, else WH0. (Salesforce
  has PRE PRODUCE in the SO's Queue, `queue__c`, but no ASAP; a later automation may use it.)
- **WH0 for now from the Shipment Plan sheet** (the user, 2026-12-23: "untuk sekarang pakai data dari spreadsheet
  problem sheet dulu", "itu yg wh0"): an order released in Salesforce leaves Paid Open Orders on the day it ships
  (an SO shipping 23 Des was Released 23/12), so the dashboard's list loses today's shipments. The reps'
  PROBLEM LIST sheet, tab **Shipment Plan**, keeps them. The dashboard's API stays for later.
- **How WH0 comes over**: an API in wholesale-dashboard, read with a key (the user chose it over reading its
  database: the rule of what the page shows stays in one place).
- **Shopify rows**: "untuk yang shopify datanya diambil dari spreadsheet" `LIST SHIPMENT SHOPIFY 2026.xlsx`
  (an .xlsx in a shared drive, not a Google Sheet; its Drive file id is `SHOPIFY_DRIVE_FILE_ID` in `.env`), read
  with the Google service account web-apps uses (dialy-report-bot). Every row of sheet MASTER with an ACTUAL
  SHIP, filtered by a date range on the page ("ambil semua ... kasi filter rentang tanggalnya"). Status = SY, no
  SO, as in the pasted pivot.
- **What ships today** (the user, 2026-12-23: "tujuan shipment ini adalah mengetahui orderan yang di ship hari
  ini. Berapa total barang yang dikerjakan oleh line siapa aja. termasuk sum wip and sum complete dll sama dengan
  gambar"): the screen opens on today's ship date, and the Per SO table carries the pivot's numbers, per line Sum
  of COMPLETE and Sum of WIP, then Total complete, Total WIP and Grand total.
- **COMPLETE and WIP** come from the tracker (the user chose it): COMPLETE = pieces received at ST5 (the route's
  last step, net of receipt corrections), WIP = the rest of the qty.

## Sources (`app/shipment_sources.py`)

Both are read every `SHIPMENT_PIVOT_MINUTES` (15) by a background task started with the broker, kept in memory
(one backend process, like `shipment_feed`): the last good read, when it was read and, when the latest attempt
failed, why. A failed read keeps the last good rows. A read that changes the rows records `import`
what=`shipment_pivot`. A source without its settings is off (no task, not shown). Tests blank the settings.

**WH0 from the sheet** (when `WH0_SHEET_ID` is set; it wins over the dashboard): Google Sheets API
`values.get` of tab `WH0_SHEET_TAB` (Shipment Plan) with the same service account key as the Shopify file
(`drive.readonly`; the sheet shared with it), formatted values. The tab is blocks: a title row (SHIP DATE, SO #,
Account Name, Contact Shipping, Payment Date, LT, QTY, LINE COST, Notes; columns found by title, on every title
row), the ship date in SHIP DATE on the block's first row ("Wed, Dec 23," with SY ORDERS, Shopify's total, not
read), then one row per SO. A ship date holds until the next one; a text there that is no date ends it. The
year is the one whose weekday matches, nearest the read day (`plan_day`: "Wed, Feb 4" read in December is
2026, not 2027), else the nearest. A row counts when its SO # has an SO number (`so_key` digits); the same SO
twice on a date is one row with its QTY added; a QTY that is no number (`#N/A`, the lookup of a released order)
is 0, so that SO has no BELUM KANBAN. An SO on two dates (a split shipment) shows its jobs on both. Status
stays the kanban's STOCK? (the sheet's Notes are not read).

**WH0 from the dashboard** (no `WH0_SHEET_ID`): `GET {WHOLESALE_API_URL}/api/export/paid-orders` with `X-API-Key: {WHOLESALE_API_KEY}`. Each order:
`order_number`, `order_type`, `ship_by`, `start_ship`, `account_name`, `units`. The ship date is `ship_by`, else
`start_ship` (an order with no payment linked has no ship by); an order with neither is left out.

**Shopify**: the Drive file `SHOPIFY_DRIVE_FILE_ID`, downloaded with the service account key at
`GOOGLE_CREDENTIALS_PATH` (scope `drive.readonly`, `supportsAllDrives`; libraries `google-auth`, `requests`).
The file must be shared with the service account. Sheet `MASTER`: the header row is the first of its first 10
rows holding `Name` and `Lineitem sku`; columns by title: Name (the Shopify order), Qty, Lineitem sku, LINE,
TARGET HARI, ACTUAL SHIP. ACTUAL SHIP and TARGET HARI are kanban dates (`importer.kanban_day`, "SENIN, 21 DES",
the year nearest the read day / the ship date). A row without ACTUAL SHIP, Qty or SKU is left out. LINE goes
through `master_data.line_code_of` (RUPIASIH = RUPI), anything else as written.

## The pivot (`app/shipment_pivot.py`)

`pivot(session, start, end)` builds the rows whose ship date is in `start`..`end` from the two snapshots and the
tracker, on every request (the tracker's numbers are live):

- **WH0**: one row per order and status: ship date, `so` = order number, status = its jobs' kanban STOCK? (see above; the export's `order_type` is not read).
  The tracker's jobs of that SO (`so_key(products.so_number)` = `so_key(order)`), per line (the job's line code,
  else its kanban LINE text): complete = Σ min(finished at the last step, qty), wip = Σ qty − complete. The
  order's units the jobs do not cover (units − Σ job qty, when above 0) are WIP in the column **BELUM KANBAN**.
- **Shopify**: rows grouped by (normalised SKU, TARGET HARI). The tracker's jobs with that SKU
  (`norm_text(sku)`) and HARI (`target_date`) give their pieces received at ST5 (as above); those are handed to
  the group's orders oldest ACTUAL SHIP first (then by order), each at most its qty; the rest of each order is
  WIP. Jobs of the Wholesale channel never count here (their receipts belong to their SO row), and every
  Shopify row of the file is allocated whatever the date filter, which only picks the ship dates shown. A group
  without jobs is all WIP. The cells go to the sheet's LINE (empty: the column TANPA LINE, as a WH0 job with no
  line; BELUM KANBAN is only for units with no job yet). Then one pivot row per ACTUAL SHIP:
  status SY, `so` null, its cells added up. Assumption to check on staging data before relying on it: the
  kanban's SKU (`products.sku`) is written like Shopify's Lineitem sku (`K57C1W709-ALMOND BUTTER-M/L`).
- `lines`: the Kapasitas line codes in their order that have a cell, then any other line met (sorted), then
  BELUM KANBAN when used.

## Screen

`/shipment` (it redirected to `/` since 2026-12-11), title **Shipment**, a sidebar entry in the Laporan group
after Laporan gudang (a truck icon), roles `admin` and `warehouse` in `SCREENS`. Lazy in `App.tsx` like every
screen but the kiosk. Built from the shared parts: the pinned white title bar, `pageX` / `titleRow`, `panel`,
`FilterSelect` (filter row boxes `h-10`), `usePagination`, `lib/intl.ts` formatters. Reloads a second after a
`scan` or change event of `/api/v1/stream` (like Kanban).

From the top:

1. **Title row**: "Shipment" and per source shown its last read ("WH0 14.05 · Shopify 14.02", factory time).
2. **Banner** (sun) for a source whose latest read failed: "Data Shopify belum diperbarui: <why>." When no
   source is set up: "Sumber data shipment belum disetel."
3. **Filters**: Tanggal ship dari / sampai (sent to the API; default today, factory date; "Hari ini" goes back
   to it once another range is chosen),
   Status (every status in the rows), Line (every line in `lines`). Status and Line work in the browser: a Line
   choice keeps that line's column only and counts only its cells. In the URL: `dari`, `sampai`, `status`, `line`.
4. **Number cards**: Total pcs (complete + WIP), Complete with its share ("38 · 15%"), WIP, SO (distinct SO
   numbers; the Shopify row of a date counts as one).
5. **Per line** (a `panel`): one row per line, most WIP first: name, a progress bar, then % complete, Complete, WIP
   and Total under their titles. The bar is that line's own pieces (a grey track), filled green only for what ST5
   received; WIP is the empty track, never a fill (the user, 2026-12-23: a bar filled with orange WIP looked in
   progress when nothing was done). Its hover and screen-reader text: "PARWATI: 4 dari 16 pcs complete (25%)".
   The percent (`share`) is 100 only when nothing is left and 0 only when nothing is done. A legend in the band
   (Complete green, WIP grey). A line with nothing is left out.
6. **Per SO** (a `panel`): rows grouped by ship date, oldest first, and within a date the row without SO first,
   then SO, then status. Columns: Actual ship (only on a date's first row), SO (`shortSo`, the full SO on hover;
   "Shopify" when empty), Status (a chip: SY blue, ASAP red, PREPRODUCE sun, any other grey; always the word),
   per line two columns under the line's name, Complete and WIP (as the pivot's Sum of COMPLETE / Sum of WIP;
   empty for a line without pieces; a WIP of 0 next to pieces done in kale-ink), then Total complete, Total WIP
   and Grand total. A WIP cell is tinted sun by its share of the row's largest WIP (4 steps: 0, ≤ ⅓, ≤ ⅔,
   more), never colour alone (the numbers are there). After each date a subtotal row
   "<date> Total" in grey; the grand total as the table's last row (`tfoot`, grey, bold), so its numbers stay
   under their columns. The first three columns stay in place while the table scrolls sideways. Pagination per
   the conventions (`usePagination`, 50), on date groups so a date's rows and its subtotal never split.
7. Empty: "Tidak ada shipment untuk filter ini."

No Export Excel yet.

## API

`GET /api/v1/report/shipment-pivot?from=&to=` in `routers/read_v1.py` (the read API: an API key or a login; a
logged-in leader gets 403 `forbidden`). `from` / `to` default to today; `from` after `to` or more
than 92 days apart is 422 `bad_range`. Named pivot, not board: `shipment.shipment_board` / `GET /api/v1/shipment`
is Admin › Shipment's board. Response (`schemas.ShipmentPivot`, mirrored in `lib/api.ts`):

```
{
  "from": "2026-12-15", "to": "2026-12-29",
  "lines": ["ASTIN", "IMA", ..., "BELUM KANBAN"],
  "rows": [{ "ship_date": "2026-12-21", "so": "SO-…" | null, "status": "PREPRODUCE",
             "cells": { "ASTIN": { "complete": 6, "wip": 0 } } }],
  "sources": [{ "key": "wholesale" | "shopify", "label": "WH0" | "Shopify", "read_at": …, "checked_at": …,
                "error": null | "…" }]          // configured sources only
}
```

Totals are not in the response: the browser works them out from `rows` (`pages/shipment/shipmentPivot.ts`).

## wholesale-dashboard: `GET /api/export/paid-orders`

In `/Users/dzawil/Dzawil/wholesale-dashboard`, on a branch from `feat/paid-open-orders-exclude` (PPIC's
exclusions live there, not merged yet). `api/wholesale_api/export.py`: the orders Paid Open Orders shows by
default, `to_ship(orders, excluded, window)`: not excluded and Start ship in `paid_window(today_ny())` (an order
without Start ship is in, as on the page, `inWindow`). Each: `order_number`, `order_type`, `ship_by`,
`start_ship`, `account_name`, `units`. Its own key: `X-API-Key` compared (constant time) with `EXPORT_API_KEY`
in its `.env`; none set = 503, a wrong key = 401; no session needed. When the exclusions cannot be read
(`paid_exclusions.read` is None) it answers 503: the list would include orders PPIC took off.

## Deploy (by the user)

- Share the xlsx (or its shared drive) and the PROBLEM LIST sheet with that service account (`client_email` in its
  key file).
- reports-vm: the key file web-apps uses (`dialy-report-automation-….json`) mounted read-only into the tracker's
  backend (`docker-compose.prod.yml`, `docker-compose.staging.yml`), `GOOGLE_CREDENTIALS_PATH` pointing at it,
  `SHOPIFY_DRIVE_FILE_ID`, `WHOLESALE_API_URL` (wholesale-dashboard's address) and
  `WHOLESALE_API_KEY`; the same key as `EXPORT_API_KEY` in wholesale-dashboard's `.env`.

## Tests

- tracker `tests/test_shipment_sources.py`: MASTER parsed from a workbook built in the test (header found under
  title rows, rows without ACTUAL SHIP left out, RUPIASIH → RUPI, TARGET HARI read); no MASTER → error; the WH0
  JSON (ship by, else start ship, else left out); a failed refresh keeps the last good rows and says why.
- tracker `tests/test_shipment_pivot.py`: WH0 per line from jobs of the SO with BELUM KANBAN; Shopify received
  pieces handed out oldest ship first; rows outside the range left out; admin / warehouse / key 200, leader 403,
  none 401, bad range 422.
- Vitest `test/shipmentPivot.test.ts`: totals, Line and Status filters, date groups with subtotals, tint steps,
  SO count.
- wholesale-dashboard `api/tests/test_export.py`: `to_ship` (excluded out, window, no Start ship in); the key
  (none set 503, wrong 401, right 200), exclusions unavailable 503.

## CLAUDE.md

Replace "There is no /shipment screen any more (the user, 2026-12-11; `/shipment` redirects to the first
screen)" with a rule for this screen and its two sources.
