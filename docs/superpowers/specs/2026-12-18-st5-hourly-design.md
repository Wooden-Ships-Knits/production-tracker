# Output per jam ST5 (Laporan produksi)

The user, 2026-12-18: "aku ingin ada laporan ini" — the infashion-v2 dashboard's four cards (Target hari ini,
Target saat ini, Diterima ST5, Proyeksi output) and its "Output per jam" chart, built from this app's own data.
Choices: work time from one admin setting (A), filters Tanggal + Line (A), one backend endpoint (approach 1).

## Work time

- Settings (read with their defaults, no migration, like `planning_efficiency`): `work_start` (`"07:00"`) and
  `work_breaks` (`[["12:00", "13:00"]]`, any number), Admin › Pengaturan.
- A line's **effective hours** at a moment = minutes from `work_start` to that moment without the breaks, at most
  the line's `hours` in Kapasitas line. The line's day ends where its effective hours reach `hours` (breaks
  skipped), so each line ends at its own time. Only this report uses them: worker time keeps no shift.
- A **work day** of a line = a day its Kapasitas line is filled in (`filled`); of every line together = a day any
  line is. A past day counts every hour as gone: effective hours = `hours`.

## The numbers (per line of Kapasitas line, then summed)

- **Target hari ini** = Σ `capacity` (debt included, as Kapasitas line).
- **Target saat ini** = Σ `capacity` × effective ÷ `hours`. Foot: "N jam kerja efektif · Target kumulatif", or
  "Istirahat" while now is in a break.
- **Diterima ST5** = receipts at ST5 of the day by the job's kanban line, net of corrections (`receipt_rows`,
  as Output ST5; typed service / sample rep cells are not receipts). Pill = receipts of the lines with a
  capacity ÷ Target saat ini. **Efisiensi produksi** = MINUTE PRODUCE minutes of those receipts ÷ (MP ×
  effective × 60) over the lines with MP and hours (a past day: Kapasitas line's %EFICIENT).
- **Proyeksi output** = Σ receipts ÷ effective × `hours` over the lines with a capacity and effective > 0. Pill
  = proyeksi ÷ Target hari ini. Foot: "Mencapai target harian", "Selisih target harian −X pcs", or "Menunggu
  data hari ini" while no line has effective hours.
- A line with receipts and no capacity counts in Diterima only and is named under the cards.
- Filter Line: that line alone (its Kapasitas, its jobs' receipts).

## Output per jam

- Hours shown: from `work_start`'s hour to the hour the latest line ends (with Kapasitas; else the start hour
  + 8), at least to the 18.00 hour (the user, 2026-12-18), widened to every hour with a receipt. Today the running hour has `*`, later hours have no bar.
- Per hour: the receipts (bar and number); the change against the same hour of the **previous work day**
  (the latest work day before, within 31 days) for gone hours: ↑ / ↓ / =; the **average** of the previous
  Monday–Sunday week: per hour the mean receipts over that week's work days where the hour is a work hour
  (overlaps `work_start` … the day's end), a dashed line with its number rounded up.
- Under the title: "Penerimaan terakhir HH.MM WITA" (the day's last receipt). The data is live (no stale
  warning): the tab reloads on `scan` / `warehouse` events of `/api/v1/stream` and every minute.

## API and screen

- `GET /api/v1/report/st5-hourly?date=&line=` (`app/st5_hourly.py`, `St5Hourly`), read access like the other
  reports. `now` is the server's; a day before today is complete.
- Laporan produksi tab **Output per jam** (`?tab=per-jam&tanggal=&line=`), after Realtime, admin like the page;
  `pages/production/St5Hourly*.tsx`, a hand-drawn SVG like `LineOutputChart` (no chart library), panel cards,
  `lib/intl.ts` formatters, status never colour alone.

## Tests

pytest: effective hours (before start, in a break, after the line's end, a past day), target and projection per
line, a line without capacity, the previous work day skipping a day without Kapasitas, the average over work
hours only, corrections subtracted. vitest: hour labels, `*`, arrows, rounding up.
