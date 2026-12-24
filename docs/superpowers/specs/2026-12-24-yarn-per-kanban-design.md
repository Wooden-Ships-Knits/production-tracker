# Terima benang per kanban item

The user, 2026-12-24: "pada flow terima benang, buatkan flow nya agar di gudang benang scan per item kanban. … pada data
tersebut, sudah ada data benang yang diperlukan, jadi setelah user scan barcode benang tersebut langsung muncul data
benang apa saja yang diperlukan oleh line leader untuk mengerjakan kanban tersebut."

This replaces "per batch" of `2026-12-23-yarn-receiving-design.md`. What that spec says about Tambah benang, yarn names,
grams, cancelling, access and why yarn is apart from Produksi still holds.

## Flow

1. At the yarn warehouse the leader (or an admin) opens `/terima-benang` and scans the barcode of one kanban item (one
   row of Kanban › Data Barang). It may be typed too.
2. The item and its yarns show at once: name, **Butuh** (grams for the whole item), **Sudah diterima**, and **Diterima
   sekarang**, already filled in with what is left. The other materials of the list (buttons, zips) are named, not
   received.
3. Simpan records all rows, or the leader changes the numbers first. An emptied row is left out.
4. The next barcode may be scanned at once. When numbers were changed and not saved, the scan is refused until Simpan or
   Batal; an untouched item is left with a note that it was not saved.

## Scanned more than once

The user, 2026-12-24: "ketika leader line scan di SO yang sama, tambahkan sebuah indikator bahwa terjadi multiple scan,
dan arahkan user nya untuk menginput kenapa dia scan lebih dari sekali via dropdown".

Every scan at Penerimaan is kept, whether or not yarn is received after it. From an item's second scan on (any day, any
line) its card says "Kanban ini sudah discan N kali" with the scans before (when, who, line, why) and asks **Kenapa
discan lagi?** with a dropdown. Nothing is chosen for the leader; the yarns, Simpan and Tambah benang show once it is
answered, and another scan or line waits for it too.

| Reason | Then |
| --- | --- |
| Ambil sisa benang | go on |
| Scan sebelumnya belum disimpan | go on |
| Benang kurang atau rusak, perlu tambahan | the pop-up Tambah benang opens |
| Cek data benang saja | go on |
| Salah scan | the item is closed |
| Lainnya (explanation of 5 letters) | go on |

- What repeats is the **kanban item**. Other items of the same SO scanned before are only told ("SO 74124 juga sudah
  discan untuk 2 kanban lain"): an SO has an item per style, colour and size, each scanned once.
- Not a scan: Terima sisa in the list, and the tab Tambah benang (which asks its own reason). The same barcode again
  within 3 seconds of opening is the scanner reading one label twice; a retry after a lost answer keeps its `scan_id`.
- The list has a column Scan ("! 3x", the reasons on hover, both in Export); Detail has Riwayat scan. A question left
  open (page closed) reads "Alasan belum diisi".

## Where the need comes from (`app/yarn_needs.py`)

The imported sheets (MASTER DATA, KANBAN, DATABARANG) have no yarn columns. The product's bill of materials (BOM) has
them, and is read from the first place that has it:

1. the item's kanban row (`products.kanban_cells`), when the sheet carries MASTER KANBAN's columns (`Product: Bom1
   Gave/Extra` with `Bom1Ttl`, kilograms for the row's qty; the item's share when its qty changed since);
2. Salesforce's BOM of the item's SKU in web-apps' copy (`salesforce.product_detail`, `bomN__c` / `bomNqty__c`,
   kilograms of one garment × qty). Same address and role as FCL / AIR (`SALESFORCE_DATABASE_URL`), which also needs
   SELECT on `salesforce.product` and `salesforce.product_detail` (`deploy/warehouse-role.sql`). Read on a scan, kept 10
   minutes in memory.

A material whose code starts with Y (YCA, YST, YPL …) is a yarn. Kilograms become whole grams.

**No list** (no SKU, not in Salesforce, not reachable): the screen says why, shows the item's colours, and the leader
types the need with the grams. Receiving never waits for Salesforce, and no number is guessed.

## Rules

Counted per **kanban item + yarn**, over every line.

- The need is the list's. A typed one is used only for a yarn the list does not give (`estimate_required` without), and
  stays the first receipt's.
- The first receipt may be above the need (a whole cone); the rest only up to it (`over_estimate`). More than that is
  Tambah benang, with its reason.
- An item planned for another line is accepted with a warning, and counts at the receiving line.
- A leader cancels only their own line's receipts.
- Batches from before stay readable ("Batch 3" in the list, Detail) and can be cancelled; none is made any more.

## Data and API

Migration `0039`: `yarn_entries` takes a RECEIPT with a `barcode` instead of a `batch_id` (one of the two), and `demo`
on receipts too. Nothing else changes; the tables stay append-only and every sum reads `yarn_active`.

Migration `0040`: `yarn_scans` and `yarn_scan_reasons` (one per scan), append-only except that Reset job ini deletes the
demo bar's own scans. A job with a scan is never pruned.

- `GET /api/yarn/jobs/{code}?line=`: the item with `source`, `problem`, `yarns`, `others`, `receipts`, `extras`, workers,
  `scans` (newest first), `so_scanned`, `scan_reasons` (the dropdown, with what follows).
- `POST /api/yarn/scans` `{scan_id, barcode, line}`: counts a scan; `POST /api/yarn/scans/{scan_id}/reason`
  `{reason_code, note}`: why again, said once. Both return the item. Change `yarn` with `what=scan`.
- `POST /api/yarn/receipts` `{barcode, line, items[{entry_id, yarn, qty_g, estimate_g?}]}`: all or none; returns the item.
- `GET /api/yarn`: `rows` per item (or old batch) + yarn, whole totals.
- Change `yarn` with key `barcode` (`batch` only when an old batch's receipt is cancelled).

## Screen

- **Penerimaan**: the card "Scan barcode kanban", the item's card once one is open, the number cards (Dibutuhkan,
  Diterima, Tambahan) and the list per item + yarn with Selisih, Status, Detail and Terima sisa.
- **Tambah benang**: a scan opens the pop-up as before; the item's card has the same button.
- No box takes the focus by itself, so the next scan is always read.

**Not in it**: an account for the yarn warehouse's own staff, yarn given back, the warehouse's stock, the phone scanner.
