# Terima benang: yarn a line receives from the yarn warehouse

The user, 2026-12-23: "tambahkan flow 1 lagi di line production yaitu flow terima benang dari gudang benang. ini
terpisah dari Produksi. Tambahkan sidebar baru untuk ini. lalu track juga benangnya berapa. … leader bisa aja
nambah benang (benang kurang dari estimasi). Ini terjadi jika worker melakukan kesalahan jadi benangnya terbuang.
aku ingin kalau ada tambah benang itu dengan alasan. Kasih alasan2 yg mungkin terjadi sebagai opsi dan dengan
tambahan freetext untuk penjelasan tambahan, tambahkan other juga."

## Decisions (asked, answered by the user)

| Question | Answer |
|---|---|
| Where the estimate comes from | Typed when the yarn is received (from the yarn warehouse's paper). No BOM link. |
| Recorded per | Kanban job: the same barcode as in Produksi |
| Who records it | The line's leader, one step. The yarn warehouse has no account. |
| Unit | Whole grams |

The design (screen, reasons, rules) was approved the same day.

**Not in it**: yarn given back to the warehouse, the yarn warehouse's stock, whose mistake it was (the free text can
say it), the phone scanner (`/hp`) for this screen.

## Why its own tables

The Excel's sheet "station" lists YARN WH as process A, before KNITTING. It is not made a step of the route here:
a route counts pieces with MULAI / SELESAI, and yarn is grams per yarn. As a step it would change queue, WIP and
every report. So yarn has its own append-only tables and screen, and nothing in Produksi waits for it: a job may be
started without its yarn recorded.

## Rules

Everything is counted per **line + job + yarn** (one job may be made by two lines; each records what it got).

- **Receipt** (`RECEIPT`): yarn name, estimate (g, for all the job's pieces, required) and received (g). The first
  receipt of a yarn may be more or less than the estimate: it is what the warehouse handed over, and the
  difference shows as Selisih.
- **The rest of a delivery**: while received < estimate, the same yarn may be received again without a reason, at most
  up to the estimate (`over_estimate`). The estimate stays the first one's. From the estimate on, more yarn is a
  Tambah benang (`yarn_complete`).
- **Tambah benang** (`EXTRA`): yarn the line has received for this job, grams, a reason from the list, and an
  explanation: optional, required for Lainnya (at least 5 letters). It has no upper limit and needs no approval.
- **Reasons** (`app/yarn.py` `REASONS`, sent to the screen by the server): Salah rajut, dibongkar atau diulang ·
  Salah ukuran atau pola · Salah warna benang · Panel rusak atau bolong · Perbaikan dari QC · Benang putus atau
  kusut · Benang cacat dari gudang · Mesin bermasalah · Benang hilang atau tercecer · Estimasi kurang · Lainnya.
- **A wrong entry** is cancelled with a reason and recorded again; nothing is updated or deleted. The last receipt of
  a yarn cannot be cancelled while it has a Tambah benang (`has_extras`): cancel those first.
- **Selisih** = received + added − estimate, also as % of the estimate.
- **A job planned for another line** is accepted with a warning on the screen; the entry is the receiving line's.
- **Yarn names** are kept upper case with single spaces, so "Night navy" and "NIGHT  NAVY" are one yarn. The form
  starts with the job's colour split at "/", one row each.
- **Grams**: whole numbers, 1 to 100,000. A barcode scanned into a gram box is therefore refused, not saved.
- **Access**: a leader their own line; an admin every line (the Line filter, else the job's planned line); the ST5
  warehouse account not at all.

## Data (migration `0036`)

- `yarn_entries`: `entry_id` (made by the browser: sending it again changes nothing), `kind`, `barcode`, `line_id`,
  `yarn`, `estimate_g` (receipts only), `qty_g`, `reason_code` + `note` (extras only), `demo`, `actor`, `created_at`.
  Append-only (trigger).
- `yarn_cancellations`: `entry_id` (one per entry), `reason`, `actor`, `created_at`. Append-only.
- `yarn_active` (view): entries not cancelled. Every sum reads it, never `yarn_entries`.

A job with a yarn entry, also a cancelled one, is history: `kanban_prune` keeps it.

## API (`routers/yarn.py`, session login)

| Route | What |
|---|---|
| `GET /api/yarn?day_from=&day_to=&line=` | `rows`: every line + job + yarn with an active entry in the period, with its **whole** totals (a receipt yesterday and an extra today is one full row); `extras`: the Tambah benang of the period; `lines`, `reasons`. At most 366 days. |
| `GET /api/yarn/jobs/{code}?line=` | One job (barcode, or a UPC of exactly one job) at a line: product, suggested yarns, its yarns with what is left of the estimate, every entry (cancelled ones too), other lines that received yarn for it |
| `POST /api/yarn/receipts` | Several yarns of one job, all or none |
| `POST /api/yarn/extras` | One Tambah benang |
| `POST /api/yarn/entries/{id}/cancel` | Cancel with a reason |

Writes take one lock per job and record a change of type `yarn` (keys `barcode`, `what`), so open screens reload.

## Screen `/terima-benang`

Sidebar entry **Terima benang** right under Produksi (admin, leader). Two tabs, each with Export Excel:

- **Penerimaan**: the scan card (scan a job's barcode with no box focused, or type it and press Enter; then the job
  and one row per yarn), three number cards (Estimasi, Diterima, Tambahan) and the list of yarns with Selisih,
  Tambah benang and Detail.
- **Benang tambahan**: every Tambah benang of the period with reason, explanation, who and when.

Detail shows the job's yarn history and cancels an entry. A job scanned while the form has unsaved numbers is refused
with a message, so nothing typed is lost.

## Demo bar

On this screen the bar has "Scan ke Terima benang", which gives the chosen job to the screen as a scanner would. What
is saved from it carries `demo` (kept only where the demo is on), counts in the bar's Reset number, and Reset job ini
cancels it (extras before receipts). A Tambah benang on a yarn only the demo received is demo too, also when it is
added from the list.

## Order of work

1. Migration, models, `app/yarn.py`, router, change type, prune, with `tests/test_yarn.py`.
2. Demo Reset, with tests in `tests/test_demo.py`.
3. `lib/yarn.ts` (form rules, texts) with `yarn.test.ts`; API types.
4. Screen, sidebar, route, demo bar button.
5. Checks in a real browser; README, CLAUDE.md.
