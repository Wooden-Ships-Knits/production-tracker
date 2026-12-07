"""Reason and warning codes of a scan, with the Indonesian text shown on the station screen."""

REJECT_MESSAGES: dict[str, str] = {
    "INVALID_FORMAT": "Format barcode tidak valid",
    "DEBOUNCED": "Scan ganda diabaikan",
    "UPC_NOT_ALLOWED": "Ini barcode UPC — scan barcode produksi",
    "UNKNOWN_BARCODE": "Barcode tidak terdaftar",
    "UNKNOWN_CARD": "Kartu proses {card} tidak dikenal",
    "NEED_PROCESS": "{why}",
    "NOT_IN_ROUTE": "{process} tidak ada di alur {product_type}",
    "BAD_QTY": "Qty harus 1 atau lebih",
    "OVER_QTY": "{why}",
    "PREVIOUS_NOT_DONE": "Urutan salah: {label} belum selesai",
}

WARNING_MESSAGES: dict[str, str] = {
    "SKIPPED_STEPS": "Tahap terlewat: {labels}",
    "RESUMED": "Lanjutan dari {since}: waktu dijeda {paused}",
    "UNKNOWN_OPERATOR": "NIK {badge} tidak dikenal",
}


def reject_message(code: str, **values: object) -> str:
    return REJECT_MESSAGES[code].format(**values)


def warning(code: str, **values: object) -> dict[str, str]:
    return {"code": code, "message": WARNING_MESSAGES[code].format(**values)}
