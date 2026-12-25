"""Reason and warning codes of a scan, with the Indonesian text shown on the station screen."""

# The reason the Demo bar's Reset cancels its transactions with (app/demo.py): not an edit of the
# floor's, so the parts line of /scan does not mark it (scans._part_edits).
DEMO_RESET_REASON = "Reset demo"

REJECT_MESSAGES: dict[str, str] = {
    "INVALID_FORMAT": "Format barcode tidak valid",
    "DEBOUNCED": "Scan ganda diabaikan",
    "UPC_AMBIGUOUS": "UPC ini dipakai {count} kanban — scan barcode kanban",
    "UNKNOWN_BARCODE": "Barcode tidak terdaftar",
    "UNKNOWN_CARD": "Kartu proses {card} tidak dikenal",
    "CARD_WRONG_TYPE": "Kartu {card} khusus {product_type}",
    "NEED_PROCESS": "{why}",
    "NOT_IN_ROUTE": "{process} tidak ada di alur {product_type}",
    "BAD_QTY": "Qty harus 1 atau lebih",
    "OVER_QTY": "{why}",
    # SELESAI above the worker's open MULAI (started, not finished) of that process and part.
    "OVER_STARTED": "Melebihi yang dimulai: {started} pcs di-MULAI belum selesai di {where}",
    "PREVIOUS_NOT_DONE": "Urutan salah: {label} belum selesai",
    "ORDER_FULL": "Order sudah penuh: {received}/{total} pcs diterima gudang",
    "SHIPMENT_CLOSED": "Shipment {date} sudah ditutup",
    "START_AFTER_FINISH": "Jam Mulai {start} harus sebelum Jam Selesai {finish}",
}

WARNING_MESSAGES: dict[str, str] = {
    "SKIPPED_STEPS": "Tahap terlewat: {labels}",
    "RESUMED": "Lanjutan dari {since}: waktu dijeda {paused}",
    "UNKNOWN_OPERATOR": "ID Karyawan {badge} tidak dikenal",
    "REPEAT_CONFIRMED": "Sudah pernah diterima ({done}/{total}): dikonfirmasi qty lain",
    "OTHER_LINE": "Awalnya di-assign ke line {planned}, dikerjakan di line {line}",
    "NOT_SENT": "Belum dikirim dari line: dikirim {sent} pcs, diterima {received} pcs",
    # SELESAI no MULAI (open lot) covers and no Jam Mulai typed: counted, without work time.
    "NO_START": "Tanpa MULAI: menit kerja tidak dihitung",
    # A REPAIR… card: recorded and timed, the pieces were counted when first made.
    "REPAIR": "Repair: dicatat, tidak menambah pcs",
}


# A held scan (status FLAGGED): recorded, not counted until the ST5 operator resolves it.
FLAG_MESSAGES: dict[str, str] = {
    "DUPLICATE_RECEIPT": "Barcode ini sudah pernah diterima di {label} ({done}/{total}):"
    " ditahan sampai dipilih Terima atau Buang",
}


def flag_message(code: str, **values: object) -> str:
    return FLAG_MESSAGES[code].format(**values)


def reject_message(code: str, **values: object) -> str:
    return REJECT_MESSAGES[code].format(**values)


def warning(code: str, **values: object) -> dict[str, str]:
    return {"code": code, "message": WARNING_MESSAGES[code].format(**values)}
