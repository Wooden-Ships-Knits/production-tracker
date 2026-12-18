# Transaksi: every transaction of every line and ST5, editable, and a read-only log

The user, 2026-12-18: "Aku ingin ada log semua transaksi di semua line dan st5 di admin. Lalu log
untuk setiap account sesuai dengan accountnya. Lalu tambahkan juga itu bisa diedit dan setiap
editan ada track pengubahannya di line dan admin."

Decisions (asked one by one):

- The log holds **scans at the lines** (MULAI / SELESAI), **Kirim ke ST5**, **receipts at ST5** and
  **scans the server refused**.
- Edits are allowed on **any date**, under the rules that already hold (a scan sent to ST5 or a
  RESUMED MULAI is not edited, a closed shipment date locks receipts).
- **Kirim ke ST5 becomes editable**: cancel a send or lower its qty, with a reason; the pieces can
  be sent again.
- **One menu "Log transaksi"** (`/log-transaksi`) for admin, leader and gudang, its content by
  account. /scan and /st5 stay as they are.
- The edit trail shows **both ways**: a row that was edited is marked "Diedit" and opens its own
  history, and a tab lists every edit (filters, Export Excel).

Revised the same day, after a first look (the user: "sebaiknya log jangan diedit, bagaimana best
practicenya? aku ingin data transaksi tetap ditampilkan semua lalu ada lognya"): the data and the
log are kept apart, as an audit trail should be.

- The menu is **Transaksi** (`/transaksi`) with two tabs. **Data transaksi**: every transaction as
  it is now (cancelled, refused and held ones stay), editable where allowed. **Log**: one row per
  event (made, refused, sent, received, held, the decision on a hold, edited with before → after,
  who and why), in time order, **read only for everyone**, admin included. Riwayat on either tab
  opens one transaction's timeline.
- Who confirmed each scan is recorded with it (`detail.confirmed_by`), so the log says who did
  every step.

## 1. Who sees what

| Account | Data transaksi and Log | Can edit (Data transaksi) |
|---|---|---|
| admin | every line and ST5, filter Tempat (a line, or ST5) | everything editable |
| leader | their own line: scans and refused scans at its stations, its Kirim ke ST5 | its scans and its sends |
| gudang | ST5: receipts (held and discarded ones too) and refused scans there | receipts |

The Log follows the same split. The server decides the scope from the login; a leader without
a line gets 403.

## 2. Where the log comes from

Read from the tables that already exist, nothing copied (`app/transaction_log.py`):

- scans at a line station (`default_action IS NULL`): ACCEPTED is a "Scan line" row with its qty
  after its edits (`NET_SCAN_QTY`); pieces an edit added are their own row, as in Daftar Produksi.
- scans at a warehouse station: one row per receipt with its edits folded in
  (`RECEIPT_EDITS_CTE`), a held one (FLAGGED, unresolved) as "Ditahan", a discarded one as
  "Dibuang"; an accepted flag shows as its ACCEPTED event.
- REJECTED at any station of the scope: "Ditolak" with the reason the station got.
- `st5_sent` (below): one row per send, qty after its edits, 0 = cancelled.

Rows are read for a period of factory days (`dari` / `sampai`, at most 62 days, the page opens on
today); every row of the period is loaded and the page draws one page at a time.

## 3. The edit trail

Every edit is already stored, append-only, with who, when and why: `scan_corrections` and the
ACCEPTED events with `detail.corrects` (production), `warehouse_events` UNRECEIVE and the same
added events (receipts), and the new `st5_transfer_corrections` (sends). An edit is all rows that
share a `correction_id`. Before → after is worked out by replaying the edits of the same row in
time order from its first qty: CANCEL (→ 0), QTY (a → b), BARCODE (the pieces moved to another
barcode). The log (`GET /api/log/events`) turns these into events: one per transaction made (a scan with its
first qty and who confirmed it, a refused scan, a send, a receipt), a held receipt and the decision
on it (Terima makes a receipt: that receipt is told by the decision, not as a new one), and one per
edit. Pieces an edit added are part of that edit, not a scan of their own. `?target=<id>` gives one
transaction's events whatever the date (its timeline). Nothing in the log can be changed: the
endpoint only reads, and every table behind it is append-only.

`POST /api/scans` records the session's account as `detail.confirmed_by` (the leader who pressed
Konfirmasi on the kiosk); a scan from a device without a session, or one made before this, has none.

## 4. Editing Kirim ke ST5

Migration `0028`: `st5_transfer_corrections` (correction_id, transfer_id, kind CANCEL / QTY, the
pieces taken back, reason, actor, created_at; append-only) and the view `st5_sent` (each send with
its qty after its edits). Every reader of sent pieces reads `st5_sent` (what is left to send,
NOT_SENT, Kanban / Laporan produksi Kirim ke ST5, transfer_mismatch, /station/transfers without
cancelled sends). `POST /api/transfers/{transfer_id}/correct`: the line's leader or an admin,
reason required, qty only lower; a scan whose sends were all cancelled can be edited again.

## 5. Screens

`/transaksi` in the sidebar's Laporan group: tabs Data transaksi and Log (`?tab=log`), a filter bar
(Periode, Tempat for admin), column filters, Export Excel and pagination like every list. On Data
transaksi, Edit opens the existing edit dialog (production, receipt, or the new send mode: Batalkan
/ Ubah qty) and Riwayat (✎ Diedit N× once edited) the transaction's timeline; the Log has no Edit
anywhere: its column Riwayat edit offers Lihat (the timeline) only on the events of a transaction
that was edited (`edited` in the API), "–" on the others. The page reloads on the change feed.
