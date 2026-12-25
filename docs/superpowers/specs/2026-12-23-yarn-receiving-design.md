# Terima benang: yarn a line receives from the yarn warehouse

**Receiving per batch was replaced on 2026-12-24 by receiving per kanban item: `2026-12-24-yarn-per-kanban-design.md`.
Tambah benang and the rest below still hold.**

The user, 2026-12-23: "tambahkan flow 1 lagi di line production yaitu flow terima benang dari gudang benang. ini
terpisah dari Produksi. Tambahkan sidebar baru untuk ini. lalu track juga benangnya berapa. … leader bisa aja
nambah benang (benang kurang dari estimasi). Ini terjadi jika worker melakukan kesalahan jadi benangnya terbuang.
aku ingin kalau ada tambah benang itu dengan alasan. Kasih alasan2 yg mungkin terjadi sebagai opsi dan dengan
tambahan freetext untuk penjelasan tambahan, tambahkan other juga."

## Decisions (asked, answered by the user)

| Question | Answer |
|---|---|
| Where the estimate comes from | Typed when the yarn is received (from the yarn warehouse's paper). No BOM link. |
| Received per | **Batch**: one delivery for many styles (a correction the same day, see below) |
| Styles in a batch | Not recorded for now; they come with the yarn warehouse's own data later |
| Tambah benang recorded for | The job with the problem, and the worker when it was a worker's mistake |
| Who records it | The line's leader, one step. The yarn warehouse has no account. |
| Unit | Whole grams |

The first version recorded every receipt per kanban job. The user corrected it: "untuk sekarang, benang2 itu untuk
banyak style jadi terima batch. sebenarnya nanti ada data yang dikirimkan gudang benang untuk mempersiapkan benangnya
untuk style apa2 aja", and for Tambah benang: "job yang bermasalah lalu catat siapa worker yang melakukan kesalahan
itu semisal itu kesalahan dari worker".

**Later**: the yarn warehouse's data (which styles a batch is for, the estimates) comes as an Excel file. An import
needs a sample of that file first; the batch is where it will hang on.

**Not in it**: yarn given back to the warehouse, the yarn warehouse's stock, how much of a batch each style used,
the phone scanner (`/hp`) for this screen.

## Why its own tables

The Excel's sheet "station" lists YARN WH as process A, before KNITTING. It is not made a step of the route here:
a route counts pieces with MULAI / SELESAI, and yarn is grams per yarn. As a step it would change queue, WIP and
every report. So yarn has its own append-only tables and screen, and nothing in Produksi waits for it.

## Rules

**Receiving** is counted per **batch + yarn**.

- A batch belongs to one line and has a number that runs on per line (1, 2, 3 …). It names no job.
- **Receipt** (`RECEIPT`): yarn name, estimate (g, for the whole batch, required) and received (g). The first receipt
  of a yarn may be more or less than the estimate: it is what the warehouse handed over, and the difference shows
  as Selisih.
- **The rest of a batch** (Terima sisa): while received < estimate, the same yarn may be received again on that batch,
  at most up to the estimate (`over_estimate`), which stays the first one's. Yarns not in the batch yet may join it.
- **Status** of a yarn in a batch: Lengkap, Belum lengkap, Dibatalkan.

**Tambah benang** (`EXTRA`) is counted per **job**, at the line that takes the yarn. It is tied to no batch.

- The job's barcode, a yarn (one of the job's colours or any other), grams, a reason from the list, and an explanation:
  optional, required for Lainnya (at least 5 letters). No upper limit, no approval.
- **Reasons** (`app/yarn.py` `REASONS`, sent to the screen by the server), each with its answer to "Kesalahan worker?":
  - yes: Salah rajut, dibongkar atau diulang · Salah ukuran atau pola · Salah warna benang
  - no: Benang cacat dari gudang · Mesin bermasalah · Estimasi kurang · Benang tidak ada di daftar (2026-12-25)
  - the leader says: Panel rusak atau bolong · Perbaikan dari QC · Benang putus atau kusut · Benang hilang atau
    tercecer · Lainnya
- The leader can change that answer. With **Ya** the worker is required: one of those who scanned the job (shown with
  their processes), an ID card scanned in the pop-up, or a NIK. The worker must be active (`operator_not_found`).
- **A job planned for another line** is accepted with a warning on the screen; the entry is the receiving line's.

**Both**

- **A wrong entry** is cancelled with a reason and recorded again; nothing is updated or deleted. It stays in the lists
  as Dibatalkan and out of every total.
- **Yarn names** are kept upper case with single spaces, so "Night navy" and "NIGHT  NAVY" are one yarn. While typing,
  the screen offers the names used before and the colours of the line's jobs of about now. A barcode is no name
  (`yarn_is_barcode`).
- **Grams**: whole numbers, 1 to 100,000. A barcode scanned into a gram box is therefore refused, not saved.
- **Sending again** after a lost answer stores once (`entry_id`, `batch_id` made by the browser); sent again with other
  values it is refused (`already_saved`), so a change is never dropped in silence.
- **Access**: a leader their own line; an admin every line (a new batch needs a line chosen first, a Tambah benang
  without one goes to the job's planned line); the ST5 warehouse account not at all.

## Data (migration `0036`)

- `yarn_batches`: `batch_id`, `line_id`, `number` (unique per line), `actor`, `created_at`.
- `yarn_entries`: `entry_id`, `kind`, `line_id`, `yarn`, `qty_g`, `actor`, `created_at`; receipts have `batch_id` and
  `estimate_g`, extras `barcode`, `reason_code`, `note`, `operator_badge` (null = not a worker's mistake) and `demo`.
- `yarn_cancellations`: `entry_id` (one per entry), `reason`, `actor`, `created_at`.
- `yarn_active` (view): entries not cancelled. Every sum reads it, never `yarn_entries`.

All three tables are append-only (trigger). A job with a Tambah benang, also a cancelled one, is history:
`kanban_prune` keeps it.

## API (`routers/yarn.py`, session login)

| Route | What |
|---|---|
| `GET /api/yarn?day_from=&day_to=&line=` | `rows`: every batch + yarn with a receipt in the period, with its **whole** totals; `extras`: the Tambah benang of the period; `lines`, `reasons`. At most 366 days. |
| `GET /api/yarn/names?line=` | Yarn names to offer while typing |
| `GET /api/yarn/batches/{batch_id}` | One batch: its yarns with what is left, every receipt (cancelled ones too) |
| `GET /api/yarn/jobs/{code}?line=` | One job (barcode, or a UPC of exactly one job) for Tambah benang: product, suggested yarns, who worked on it, the line's workers, what was added already |
| `GET /api/yarn/workers/{badge}` | An ID card or NIK: any active worker |
| `POST /api/yarn/receipts` | The yarns of one batch, all or none; a new `batch_id` makes the batch |
| `POST /api/yarn/extras` | One Tambah benang |
| `POST /api/yarn/entries/{id}/cancel` | Cancel with a reason |

Writes take one lock per line and record a change of type `yarn` (keys `batch` or `barcode`, and `what`), so open
screens reload.

## Screen `/terima-benang`

Sidebar entry **Terima benang** right under Produksi (admin, leader). Two tabs, each with a period and Export Excel:

- **Penerimaan**: the card Terima batch (one row per yarn; Enter goes to the next box and after the last one to a new
  yarn), three number cards (Estimasi, Diterima, Tambahan) and the list of yarns per batch with Selisih, Status,
  Detail (every receipt, Batalkan) and Terima sisa, which loads that batch into the card.
- **Tambah benang**: a card for the job's barcode, scanned or typed, and the list with job, yarn, reason, worker,
  explanation, who recorded it, and Batalkan.

A job's barcode scanned on either tab, with no box focused, opens the Tambah benang pop-up; numbers typed for a batch
stay. Terima sisa of another batch is refused with a message while numbers are unsaved.

## Demo bar

On this screen the bar has "Scan ke Tambah benang", which gives the chosen job to the screen as a scanner would. What
is saved from it carries `demo` (kept only where the demo is on), counts in the bar's Reset number, and Reset job ini
cancels it. A batch names no job, so nothing of it is demo: a batch tried out is cancelled by hand.
