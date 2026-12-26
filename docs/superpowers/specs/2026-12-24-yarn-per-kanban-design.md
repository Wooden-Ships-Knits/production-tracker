# Penerimaan Benang per kanban item

The user, 2026-12-24: "pada flow terima benang, buatkan flow nya agar di gudang benang scan per item kanban. … pada data
tersebut, sudah ada data benang yang diperlukan, jadi setelah user scan barcode benang tersebut langsung muncul data
benang apa saja yang diperlukan oleh line leader untuk mengerjakan kanban tersebut."

This replaces "per batch" of `2026-12-23-yarn-receiving-design.md`. What that spec says about Tambah benang, yarn names,
grams, cancelling, access and why yarn is apart from Produksi still holds.

## Who records what (the user, 2026-12-25)

"setelah gudang mengonfirmasi, berarti secara real nya leader sudah menerima benang tersebut jadi secara otomatis di akun
leader juga sudah ikut terkonfirmasi. hal ini dilakukan agar mengurangi inputtan yang harus diinputkan oleh leader/line."

- **Gudang benang** (role `yarn`; an admin too) writes everything about yarn: marks it prepared, scans the kanban item,
  confirms what it gave, records Tambah benang, answers why it scanned again, cancels.
- **The leader** writes nothing. One record (`yarn_entries`) is the warehouse's hand-over and the line's receipt; the
  leader's Penerimaan Benang shows it at once (change `yarn`). For Tambah benang the leader only tells the reason and the
  worker. Until 2026-12-25 the leader scanned and pressed Simpan; those receipts stay and count.

## Flow

1. Gudang benang marks the item prepared on **Persiapan Benang** (below). Not required.
2. On **Penerimaan Benang** (`/terima-benang`; "Terima benang" until 2026-12-25) it scans the barcode of one kanban item
   (one row of Kanban › Data Barang; the user's "barcode SO"), or types it.
3. The item and its yarns show at once: name, **Permintaan** (grams for the whole item; it was "Butuh" until the
   user's 2026-12-24 ask, the same word on every part of the page), **Sudah diberikan**, and **Diberikan sekarang**,
   already filled in with what is left. The other materials of the list (buttons, zips) are named, not recorded.
4. **Sudah diberikan ke leader** records all rows ("Tersimpan"), the numbers changed first when needed. An emptied row
   is left out. It is the line's receipt too: status **Sudah diterima** (or **Sebagian**), the time and
   "Diberikan oleh" the account, on every screen.
5. The next barcode may be scanned at once. When numbers were changed and not confirmed, the scan is refused until that
   button or Batal; an untouched item is left, and an orange line on the card says it was not
   confirmed until Buka lagi (no scan, never asked why), a receipt, or Abaikan.

**Line penerima** is the item's planned line and can be changed on its card (typed numbers stay). An item whose kanban
names no line asks for one before it opens (`line_required`). An item not marked prepared is given all the same, with a
notice. Without an answer from the server the card says "Belum tersimpan", keeps what was typed, and pressing again
records it once.

## Scanned more than once

The user, 2026-12-24: "ketika leader line scan di SO yang sama, tambahkan sebuah indikator bahwa terjadi multiple scan,
dan arahkan user nya untuk menginput kenapa dia scan lebih dari sekali via dropdown".

Every scan at Penerimaan Benang is kept, whether or not yarn is given after it. (Gudang benang scans since 2026-12-25; the
leader did before.) From an item's second scan on (any day, any
line) its card says "Kanban ini sudah discan N kali" with the scans before (when, who, line, why) and asks for the
**Alasan scan ulang** with a dropdown (the label the export uses too; the user, 2026-12-24, it was "Kenapa
discan lagi?"). Nothing is chosen beforehand; the yarns, the button and Tambah benang show once it is answered, and
another scan waits for it too.

| Reason | Then |
| --- | --- |
| Ambil sisa benang | go on |
| Scan sebelumnya belum disimpan | go on |
| Benang kurang atau rusak, perlu tambahan | the pop-up Tambah benang opens |
| Cek data benang saja | go on |
| Salah scan | the item is closed |
| Lainnya (explanation of 5 letters) | go on |

- **Batal** beside Lanjut (the user, 2026-12-25: "tambahkan tombol Batal, disamping tombol Lanjut yang dapat ditekan oleh
  user ketika user ingin membatalkan hasil scan nya") takes the scan back: it counts no more (not in "discan N kali",
  the orange rows, Riwayat scan or Export) and needs no reason. The page is as it was before that scan: the item that
  was open comes back, else the card closes. Not once the reason is saved. The reason "Salah scan" stays: it closes
  the item too, but keeps the scan in the history.
- What repeats is the **kanban item**. Other items of the same SO scanned before are only told ("SO 74124 juga sudah
  discan untuk 2 kanban lain"): an SO has an item per style, colour and size, each scanned once.
- Not a scan: Beri sisa in the list, and Berikan in Siap diambil. The same barcode again
  within 3 seconds of opening is the scanner reading one label twice; a retry after a lost answer keeps its `scan_id`.
- The list has no Scan column (it said "3x"; the user, 2026-12-24: "hilangkan kolom scan nya"), so no filter on the
  count or the reasons either, and not the reasons: the line "Alasan scan ulang: …" under the item's yarns was taken out once Detail had them (the user, 2026-12-24: "hilangkan saja label ini, tapi make sure data ini muncul di
  detail nya"). Export has the count and the reasons as columns, a reason with
  its explanation ("Lainnya: Cone tertukar") and "Scan ke-3: " before each once there are several. A question left open
  (page closed) reads "Alasan belum diisi" there and in Detail.
- The rows of an item scanned more than once are orange, with a bar at their start (the user, 2026-12-24: "highlight
  baris tersebut dengan warna orange"); how often is said on hover and to a screen reader.
- Detail has the table **Riwayat scan** right under the yarns (the user, 2026-12-24: "dia scan ke berapa pada jam
  berapa, … tampilkan alasannya"): every scan, the first one first, with its date and time, who, which line and, from
  the second on (orange), why (`scanWhy`), under the line's name, not in a column (the user, 2026-12-24). Riwayat penerimaan follows. Yarn received before scans were counted says so.

## Where the need comes from (`app/yarn_needs.py`)

MASTER DATA has no yarn columns. The product's bill of materials (BOM) is read from the first place that has it:

1. the item's yarn columns (`kanban_yarns`; "Upload data benang" below): `Product: Bom1 Gave/Extra` with `Bom1Ttl`,
   kilograms for the row's qty; the item's share when its qty changed since;
2. Salesforce's BOM of the item's SKU in web-apps' copy (`salesforce.product_detail`, `bomN__c` / `bomNqty__c`,
   kilograms of one garment × qty). Same address and role as FCL / AIR (`SALESFORCE_DATABASE_URL`), which also needs
   SELECT on `salesforce.product` and `salesforce.product_detail` (`deploy/warehouse-role.sql`). Read on a scan, kept 10
   minutes in memory.

A material whose code starts with Y (YCA, YST, YPL …) is a yarn. Kilograms become whole grams.

**No list** (no SKU, not in Salesforce, not reachable): the screen says why, shows the item's colours, and gudang
benang types the need with the grams. Receiving never waits for Salesforce, and no number is guessed.

## Upload data benang

The user, 2026-12-26: "di role admin kamu tambahkan cara agar user bisa menginputkan data kanban yang berisikan data benang
yang diperlukan … tapi make sure juga agar user bisa upload data kanban yang tidak berisikan data benang nya juga. data
kanban yang sudah berisikan data benang ini nantinya akan muncul di akun dengan role gudang benang", with PPIC's sheet as the
example; then: match the rows by themselves, and list on Persiapan Benang only the kanban that have yarn data.

- **One door** (the user, 2026-12-26, after choosing Data kanban or Data benang first turned out "agak ribet"): Upload Kanban
  (admin only) takes one or two files at once, pasted cells or the Dropbox workbook, and recognises what each holds by its columns
  (`app/kanban_upload.py`): GENERATE CODE = data kanban, Bom columns without it = data benang; one workbook may hold both sheets. Only
  kanban: saved, its yarns may follow. Only yarn: into the kanban already here. Both: together. Two files of the same kind are refused.
- **The sheet** (`app/kanban_yarn.py`): the titles stand in one of the first 10 rows (row 3 in PPIC's template) and may
  have line breaks; there is no GENERATE CODE, COLOR or SIZE. Subtotal rows (`/` and a sum, no SO) and rows of empty
  formulas are left out. Kilograms may be written `1,3192`. A file's first sheet with Bom columns and rows is read, others are
  named. Materials that are no yarn (buttons, labels) are named and not saved. A kanban file whose titles are not in
  row 1 is refused with that said.
- **Matching**: the SO's last five digits (`0070123` = `SO-260101-0070123`, a lost zero in front is put back; an exact SO
  goes first; the last digits alone only when one side has no more than five of them, so `0002615` is not `#302615`), the Product Code, and the whole name against `style-color-size`, without regard to case or double spaces.
  The name is never cut at `-`: colours have it too. Several items fit: the Qty decides when it leaves exactly one.
- **The check before saving** (`KanbanCheck.tsx`, rules in `kanbanUpload.ts`): one table, each kanban with its yarns and grams beside
  it; the rows that cannot be saved stand on top in red with their file's row, the reason and what to do (no kanban fits, twins, two rows of
  one item, no yarn, a number that cannot be read, more than 2 kg per piece, a yarn already given under another name, which would be
  given twice; a kanban row without a usable barcode, qty or HARI). They are left out and never hold back the others. The
  file still missing is added there (`UploadSlot.tsx`), a kanban row is corrected with Ubah (`KanbanRowEditor.tsx`). CEK YARN (`HOLD`) is
  shown as written and is no rule: its meaning is not known yet. The screen asks `/match`, which runs Simpan and rolls it back, so it shows
  what Simpan will do; Simpan writes kanban then yarns in one commit, matched again on the server. After Simpan the rows that were not
  saved stay in the pop-up, with Export Excel, until Tutup.
- **What is written**: `kanban_yarns` (migration `0044`: `barcode`, `item` = SO, product code, style, colour and size
  the yarns were given for, `cells` = the Bom columns and QTY, `actor`,
  `updated_at`), one row per item, replaced by the next upload. Never the item's line, HARI or qty: a difference is a
  warning. Not in `products.kanban_cells`: every kanban upload and Dropbox sync writes that column whole and would erase it.
  A kanban sheet that has Bom columns itself fills `kanban_yarns` too (`actor` NULL), but not over an admin's upload for
  the same item. When a barcode becomes another item, its yarns are not used any more and Penerimaan Benang says so until
  they are uploaded again (`yarn_needs.item_of`, `STALE`); a yarn of the old item given in part keeps what was given and
  has nothing left ("Tidak diminta lagi").
- **After it**: what the item needs is worked out again (`yarn_item_needs`, also when a kanban upload changes the
  qty: `follow_items`), what was given stays.
- API: `POST /api/admin/import/kanban/preview` (file), `.../preview-text`, `.../preview-dropbox` → `{kanban, yarn}`;
  `.../kanban/match` and `/api/admin/import/kanban` take `{rows, yarns}`. Change `import` with `what=kanban` and `what=kanban_yarn`;
  Persiapan Benang and Penerimaan Benang reload on it (`changesNeeds`; an open item too, unless numbers are being typed).

**Not in it**: typing yarns in the app, making kanban items from a sheet without barcodes, reading this sheet from Dropbox.

## Rules

Counted per **kanban item + yarn**, over every line.

- The need is the list's. A typed one is used only for a yarn the list does not give (`estimate_required` without), and
  stays the first receipt's.
- The first receipt may be above the need (a whole cone); the rest only up to it (`over_estimate`). More than that is
  Tambah benang, with its reason.
- An item given to another line than planned is accepted with a warning, and counts at the receiving line.
- Writing (scan, why, receipt, Tambah benang, cancel, looking a worker up) is `403` for a leader; reading is their own
  line: an item planned for another line only when some of its yarn went to theirs (`other_line`), then with its whole totals.
- A first receipt above the need is said in orange beside the button (`overNeed`), never blocked.
- An `entry_id` sent again is answered as saved only when all of it is the same, the line too (`already_saved`), and never
  once it was cancelled.
- Batches from before stay readable ("Batch 3" in the list, Detail) and can be cancelled; none is made any more.

## Data and API

Migration `0039`: `yarn_entries` takes a RECEIPT with a `barcode` instead of a `batch_id` (one of the two), and `demo`
on receipts too. Nothing else changes; the tables stay append-only and every sum reads `yarn_active`.

Migration `0040`: `yarn_scans` and `yarn_scan_reasons` (one per scan), append-only except that Reset job ini deletes the
demo bar's own scans. A job with a scan is never pruned.

Migration `0041`: `yarn_scan_cancellations` (one per scan, append-only alike) and the view `yarn_scans_active` without
those scans, which every count reads.

- `GET /api/yarn/jobs/{code}?line=`: the item with `source`, `problem`, `yarns`, `others`, `receipts`, `extras`, workers,
  `scans` (newest first), `so_scanned`, `scan_reasons` (the dropdown, with what follows).
- `POST /api/yarn/scans` `{scan_id, barcode, line}`: counts a scan; `POST /api/yarn/scans/{scan_id}/reason`
  `{reason_code, note}`: why again, said once; `POST /api/yarn/scans/{scan_id}/cancel`: Batal (`409 already_saved` once
  explained; a cancelled scan sent or explained again is `409 scan_cancelled`). All return the item. Change `yarn` with
  `what=scan`.
- `POST /api/yarn/receipts` `{barcode, line, items[{entry_id, yarn, qty_g, estimate_g?}]}`: all or none; returns the item.
- `GET /api/yarn`: `rows` per item (or old batch) + yarn, whole totals.
- Change `yarn` with key `barcode` (`batch` only when an old batch's receipt is cancelled).

## Screen

One page, no tabs (the user, 2026-12-24: "tab tambah benang digabung ke penerimaan saja, karena flow nya jadi satu
dengan container scan barcode kanban"):

- **Receiving**: the card "Scan barcode kanban", which also holds the item once one is open (the user, 2026-12-24:
  "gabungkan ini ke 1 container"), the number cards (Permintaan, Diterima, Tambahan) and the list per item + yarn with
  Selisih, Status, Diberikan oleh, Detail and Beri sisa. A leader has the lists, the numbers, Detail and Export of their own
  line, and none of the buttons. The Line filter (gudang benang, admin) stands beside the period and only filters.
- **Kecilkan** (the user, 2026-12-24) folds that card to its title, which then names the item and where it stands
  ("! Belum dikonfirmasi", "! Alasan belum diisi", "✓ Lengkap"; `foldedNote`). Typed numbers stay. Lebarkan, a scan or
  Beri sisa opens it again, and so does a new load of the page: the choice is not kept.
- **Drops down after a scan** (the user, 2026-12-25: "tambahkan animasi dropdown turun ke bawah setelah user scan
  benang nya"): the item slides open from the scan box down in under half a second (`lib/dropDown.ts`). A next item starts at the height
  of the one before, so the page under it never jumps; after Alasan scan ulang only the yarns slide out; Beri sisa
  drops down as a scan does. Not when the item is only read again (a change elsewhere), nor on a computer set to less
  motion.
- **Rolls up on Batal** (the user, 2026-12-25: "tambahkan animasi ketika user klik tombol Batal"; `rollUp`): the other
  way, in 0.3 seconds, for Batal at the question why, and Batal / Tutup and "Tutup kanban ini" on the item. What was open
  before the scan then drops down again; when that is the same item only the question rolls up. The item is closed at
  once for everything else, so a scan during it opens the next one.
- **Tambah benang**: the button on the item's card, or the reason "Benang kurang atau rusak" of a repeat scan, opens the
  pop-up. The card has **one** button for more yarn (the user, 2026-12-25: "agar tidak ada 2 tombol yang memiliki fungsi
  yang sama"; `writesYarns`): Tambah benang, also for a yarn the list does not name (reason "Benang tidak ada di
  daftar"). Only while no list names the yarns and nothing was received yet, it is "+ Benang lain" under the yarns
  instead, a row of the receipt itself: there the need is typed, and no reason is asked. The list Benang tambahan stands under the receipts, only when the period has any; the number card Tambahan
  scrolls to it.
- No box takes the focus by itself, so the next scan is always read.

## Gudang benang

The user, 2026-12-25: "tambahkan 1 role lagi … role gudang benang … hanya berfokus pada pendataan benang nya saja dan bisa
ditandai kalau benang nya kalau sudah siap untuk diberikan ke line", then "pada halaman ini user hanya bisa memberi tanda
apakah benang nya sudah disiapkan atau belum. nanti akan ada menu baru namanya penerimaan benang".

- **Role `yarn`** (Gudang benang, migration `0042`): no line, covers every line, made in Pengaturan > Pengguna. It opens
  Persiapan Benang (`/siapkan-benang`) and Penerimaan Benang (`/terima-benang`); an admin too. The server refuses it
  everywhere else by default (`deps.current_user`, `read_access`): an endpoint has to let it in (`any_user`, the yarn
  module's `reader` / `writer`, the stream). `check_line_access` is not loosened.
- **Persiapan Benang** (`pages/yarn/PrepPage.tsx`, `app/yarn_ready.py`): the kanban items due (HARI) in a period, a week back
  to two weeks ahead by default, that have yarn data or were given yarn (the user, 2026-12-26: a kanban without it comes in once its yarn is uploaded; a list only Salesforce has shows on a scan), and every one waiting for its line whatever its HARI. No scan and no grams: a row has
  **Tandai siap** or **Batalkan tanda**, and under it by default its yarns, a small box each with one number, what is still to be prepared ("45 g dari 245 g" once part was given, ✓ when complete), without a label (the user, 2026-12-25; the arrow folds them away). The whole box is in the yarn's colour, white or dark text on it, the colour's name bold (the user, 2026-12-25). No system holds a yarn's colour: `lib/yarnColor.ts` lists estimates by colour name, to be checked by gudang benang; a name not in it gets a dashed white box, and a yarn given already a pale tint. They are read for the page of the list on screen at once (`POST /api/yarn/ready/yarns`, at most 200 items, one read of Salesforce). Three numbers filter
  the list: Belum disiapkan, Sudah disiapkan, Sudah diberikan. Sudah diberikan comes by itself from Penerimaan Benang;
  an item given in part is Belum disiapkan again, with "Sisa". From 640px the list fills the browser window's height and its
  rows scroll inside under the pinned header row; a phone scrolls the page (the user, 2026-12-25). Size has
  its own column, after Warna, with its own filter (the user, 2026-12-25).
- **One click, no pop-up** (the user, 2026-12-25): a prepared item's row is green with "✓ Sudah disiapkan" and Batalkan tanda.
  The row pressed stays in its place, also in the list Belum disiapkan, under a Status filter or a sort, and also when its
  mark is taken back: were it to leave at once, the next row would move up under the pointer and a quick second click would
  mark an item nobody prepared. It takes its new place once another list, period, line, column filter or sort is chosen, or
  the page is opened again; the three numbers count it right away. A second click on the same button within a second of the
  first one's answer is not read, so a double click does not take the mark back.
- **One mark at a time** waits per item (`409 already_ready`; `already_taken` once everything was given). Batalkan tanda
  takes it back (`yarn_ready_cancellations`); that id never marks again (`ready_cancelled`). Append-only; only the demo bar's marks are deleted, by Reset. A mark holds
  no grams and, since migration `0043`, no line either (`yarn_ready.line_id` stays empty): it shows at the line the kanban
  names now, and the line is chosen when the yarn is given. A mark ends (`yarn_ready_open`) with the first receipt or Tambah benang of the item recorded after it.
- What an item needs is kept at its last mark or receipt (`yarn_item_needs`, migration `0043`), so the lists know what
  is left without asking Salesforce for every row. `yarn_ready_items` (the grams of marks made before) is history.
- **Siap diambil (N)** on Penerimaan Benang: the prepared items, the longest waiting first, left out while empty. A
  leader sees those of their line; gudang benang and an admin have Berikan there, which opens the item without counting a
  scan.
- API: `GET /api/yarn/ready?day_from&day_to&line`, `GET /api/yarn/ready/jobs/{code}`, `POST /api/yarn/ready`
  `{ready_id, barcode}` (the id makes a retry idempotent), `POST /api/yarn/ready/{ready_id}/cancel`; `ready` in
  `GET /api/yarn` and in the item. Change `yarn` with `what=ready`.

**Not in it**: yarn given back, the warehouse's stock, the phone scanner, marking many items at once, the name of the
leader who fetched it.
