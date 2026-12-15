# Laporan produksi Realtime: filter HARI

The user, 2026-12-15: "di laporan produksi kasih filter tanggal". Analisis already has its Periode
(scan days); Realtime had none. Asked which date: **HARI** (`products.target_date`, the day the job must
be finished), the date every daily target already uses (spec `2026-12-11-kanban-target-design.md`).

## Behaviour

- The Realtime filter bar gets a group **HARI** after Account (kanban): two date boxes, *Dari* and
  *Sampai*. Both empty = every job, as before (the default does not change). Either side may be left
  open (only *Sampai* = everything due up to that day). "Semua tanggal" empties both; it shows only
  while a date is set.
- Only jobs whose HARI falls in the range count: the number cards, Per SO and the problems all read
  the same jobs. A job without HARI is left out while a date is set. The Line / Season / Account
  choices stay unnarrowed, like now.
- Link parameters `hari_dari` / `hari_sampai`, not Analisis' `dari` / `sampai` (those are scan days;
  the tabs keep the page's parameters, so sharing them would mix the two meanings).
- Export Excel's file name carries the range.

## Server

- `GET /api/v1/report/production` takes optional `target_from` / `target_to` (dates). From after to
  is `422 bad_range`.
- `summary._where` reads the keys `target_from` / `target_to` as `p.target_date >= / <=`, so
  `_cum_cte`, `_jobs` and `_held` follow them; no other caller passes them.
- `lib/api.ts` mirrors the parameters (the client passes a params record).

## Tests

pytest: in range, out of range, no HARI, an open side, a reversed range. vitest: the link parameters
to the request and the file name. A browser check on the dev stack.
