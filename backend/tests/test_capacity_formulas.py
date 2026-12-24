"""Kapasitas line (spec 2026-12-14-line-capacity-design.md): the formulas of the OutputFinal sheet
Menu, checked against the values the workbook computed for 2 Jul 2026 (Menu rows 8-16, header
D3:F3) and the 1 Jul report it took the debt from (sheet Monhtly, pivot AJ20:AM29)."""

from typing import Any

import pytest

from app.capacity_report import (
    Divisors,
    Received,
    compute_line,
    group_capacity,
    hr_variance,
    total_row,
)
from app.report_export import MANPOWER_COLUMNS, MENU_COLUMNS

# Per-line divisors in Menu row 13-16 (SELMA/SRI/ASTIN /190 and /180, DEV /212 and x0.8).
SELMA_LIKE = Divisors(main=190, not_full_time=180, finishing=180, special_project=180)


def inputs(**values: float) -> dict[str, float | None]:
    return dict(values)


# line -> (inputs, received, debt, divisors), as typed / computed in Menu on 2 Jul 2026.
MENU_0702: dict[str, tuple[dict[str, float | None], Received, float, Divisors]] = {
    "VERA": (
        inputs(
            mp_rajut=14,
            mp_linking=3,
            mp_finishing=1,
            mp_qc_leader=4,
            mp_absent=2,
            hours=7,
            rep_mp=2,
            rep_hours=7,
        ),
        Received(sy=6, wh0=28, sample=7, minutes=2148),
        -13.56982097186701,
        Divisors(),
    ),
    "IMA": (
        inputs(mp_rajut=12, mp_linking=4, mp_finishing=1, mp_qc_leader=3, hours=7),
        Received(sy=6, wh0=16, sample=5, minutes=1764),
        -4.529411764705884,
        Divisors(),
    ),
    "PARWATI": (
        inputs(
            mp_rajut=15,
            mp_linking=4,
            mp_finishing=1,
            mp_qc_leader=3,
            mp_absent=2,
            hours=7,
            nft_mp=1,
            nft_hours=5,
        ),
        Received(sy=6, wh0=26, minutes=860.3),
        -14.43529411764706,
        Divisors(),
    ),
    "RINCE": (
        inputs(
            mp_rajut=18,
            mp_linking=3,
            mp_finishing=2,
            mp_qc_leader=3,
            hours=7,
            rep_mp=2,
            rep_hours=7,
        ),
        Received(sy=6, wh0=20, minutes=3257.3),
        -22.06393861892583,
        Divisors(),
    ),
    "RUPI": (
        inputs(mp_rajut=13, mp_linking=5, mp_finishing=2, mp_qc_leader=3, mp_absent=1, hours=7),
        Received(sy=5, wh0=22, sample=5, minutes=1745.8000000000002),
        -15.43529411764706,
        Divisors(),
    ),
    "SELMA": (
        inputs(
            mp_rajut=12,
            mp_linking=3,
            mp_finishing=1,
            mp_qc_leader=2,
            hours=7,
            rep_mp=2,
            rep_hours=7,
        ),
        Received(sy=7, wh0=18, sample=6, minutes=930.1),
        -12.07826086956522,
        SELMA_LIKE,
    ),
    "SRI": (
        inputs(
            mp_rajut=16,
            mp_linking=5,
            mp_finishing=3,
            mp_qc_leader=3,
            hours=7,
            rep_mp=1,
            rep_hours=7,
        ),
        Received(sy=11, wh0=54, minutes=1725.1),
        8.809207161125315,
        SELMA_LIKE,
    ),
    "ASTIN": (
        inputs(
            mp_rajut=14,
            mp_linking=4,
            mp_finishing=2,
            mp_qc_leader=4,
            mp_absent=1,
            hours=7,
            rep_mp=2,
            rep_hours=7,
        ),
        Received(sy=12, wh0=25, minutes=2856.1000000000004),
        -13.494279176201374,
        SELMA_LIKE,
    ),
    "DEV": (
        inputs(),
        Received(wh0=6),
        12,
        Divisors(not_full_time=212, finishing=212, sample_rep_factor=0.8),
    ),
}

# line -> (CAPACITY AL, ACTUAL AM, VARIANCE AN, %EFICIENT AK, PERCENTAGE AA, AVAIL AJ,
#          Total MP AS, Qty as per MP AT), the values the workbook shows.
EXPECTED_0702 = {
    "VERA": (
        60.70434782608696,
        41,
        -19.70434782608696,
        0.23246753246753246,
        0.6754046698180776,
        9240,
        24,
        42.79245283018868,
    ),
    "IMA": (
        44.05882352941177,
        27,
        -17.058823529411768,
        0.21,
        0.6128170894526034,
        8400,
        20,
        35.660377358490564,
    ),
    "PARWATI": (
        61.30588235294118,
        32,
        -29.305882352941182,
        0.08905797101449275,
        0.5219727499520245,
        9660,
        24,
        42.79245283018868,
    ),
    "RINCE": (
        77.10434782608695,
        26,
        -51.10434782608695,
        0.2982875457875458,
        0.3372053682192399,
        10920,
        28,
        49.92452830188679,
    ),
    "RUPI": (
        60.89411764705883,
        32,
        -28.894117647058827,
        0.18072463768115943,
        0.5255023183925811,
        9660,
        23,
        41.009433962264154,
    ),
    "SELMA": (
        55.519908466819224,
        31,
        -24.519908466819224,
        0.12302910052910053,
        0.5583582692418659,
        7560,
        20,
        35.660377358490564,
    ),
    "SRI": (
        52.701090321712215,
        65,
        12.298909678287785,
        0.15212522045855378,
        1.2333710669591362,
        11340,
        28,
        49.92452830188679,
    ),
    "ASTIN": (
        70.19908466819223,
        37,
        -33.19908466819223,
        0.283343253968254,
        0.5270723995175538,
        10080,
        26,
        46.35849056603774,
    ),
}


def _line(name: str) -> dict[str, Any]:
    values, received, debt, divisors = MENU_0702[name]
    return compute_line(values, received, divisors, debt=debt)


@pytest.mark.parametrize("name", sorted(EXPECTED_0702))
def test_menu_row_matches_the_workbook(name: str) -> None:
    capacity, actual, variance, efficiency, percentage, avail, total_mp, qty_mp = EXPECTED_0702[
        name
    ]
    row = _line(name)
    assert row["filled"] is True
    assert row["capacity"] == pytest.approx(capacity)
    assert row["actual"] == actual
    assert row["variance"] == pytest.approx(variance)
    assert row["efficiency"] == pytest.approx(efficiency)
    assert row["percentage"] == pytest.approx(percentage)
    assert row["avail_minutes"] == pytest.approx(avail)
    assert row["total_mp_all"] == total_mp
    assert row["qty_as_per_mp"] == pytest.approx(qty_mp)


def test_extra_groups_capacity() -> None:
    """AY / BD / BI / BN: ROUNDUP(MP x hours x 60, 0) / divisor; SAMPLE REP/DEV /230 (DEV x0.8)."""
    assert group_capacity(1, 5, 212.5) == pytest.approx(1.411764705882353)  # PARWATI AY10
    assert group_capacity(2, 7, 230) == pytest.approx(3.652173913043478)  # VERA BN8
    assert group_capacity(2, 7, 230, 0.8) == pytest.approx(3.652173913043478 * 0.8)  # DEV BN16
    assert group_capacity(1, 7.01, 212.5) == 421 / 212.5  # ROUNDUP: 420.6 minutes -> 421
    assert group_capacity(None, 7, 212.5) == 0
    assert group_capacity(3, None, 212.5) == 0
    row = _line("PARWATI")
    assert row["nft_capacity"] == pytest.approx(1.411764705882353)
    assert row["base_capacity"] == pytest.approx(61.30588235294118 - 14.43529411764706)


def test_a_line_without_manpower_or_hours_has_no_capacity() -> None:
    """DEV on 2 Jul: no manpower, so the sheet shows capacity -12 (minus the debt); here it is
    "belum diisi" (None), while its received pieces still count as actual."""
    row = _line("DEV")
    assert row["filled"] is False
    assert row["capacity"] is None
    assert row["variance"] is None
    assert row["percentage"] is None
    assert row["efficiency"] is None
    assert row["actual"] == 6
    only_hours = compute_line(inputs(hours=7), Received(), Divisors(), debt=0)
    assert only_hours["filled"] is False


def test_actual_adds_service_swatch_and_output_sample_rep() -> None:
    """AM = SERVICE + SY + WH0 + SAMPLE + OUTPUT SAMPLE REP; swatch receipts count too (as in the
    daily log, sheet Manpower column SAMPLE/SWATCH)."""
    row = compute_line(
        inputs(service=3, output_sample_rep=2, mp_rajut=10, hours=7),
        Received(sy=1, wh0=2, sample=4, swatch=5),
        Divisors(),
        debt=0,
    )
    assert row["actual"] == 3 + 1 + 2 + 4 + 5 + 2


def test_debt_is_the_previous_report_variance_without_its_own_debt() -> None:
    """Debt on 2 Jul = VARIANCE of the 1 Jul report in Monhtly (Q2), whose capacity has no debt:
    VERA 1 Jul: 21 MP x 7 h, NOT FULL TIME 1 x 5 h, SAMPLE REP 2 x 7 h, actual 7 SY + 26 WH0."""
    vera_0701 = compute_line(
        inputs(mp_rajut=21, hours=7, nft_mp=1, nft_hours=5, rep_mp=2, rep_hours=7),
        Received(sy=7, wh0=26),
        Divisors(),
        debt=-99,  # whatever its own debt was, the next day's debt ignores it
    )
    assert vera_0701["base_capacity"] == pytest.approx(46.56982097186701)
    assert vera_0701["variance_base"] == pytest.approx(MENU_0702["VERA"][2])
    ima_0701 = compute_line(
        inputs(mp_rajut=20, hours=7), Received(sy=10, wh0=25), Divisors(), debt=0
    )
    assert ima_0701["variance_base"] == pytest.approx(MENU_0702["IMA"][2])


def test_header_totals() -> None:
    """D3 Actual = SUM(AM8:AM16) = 297; E3 Capacity = SUM(AL) of the lines with a capacity."""
    rows = [_line(name) for name in MENU_0702]
    total = total_row(rows)
    assert total["actual"] == 297
    # The workbook's 470.4876 includes DEV's -12 (no manpower); here DEV has no capacity.
    assert total["capacity"] == pytest.approx(470.48760263830934 + 12)
    assert total["variance"] == pytest.approx(297 - (470.48760263830934 + 12))
    assert total["sy"] == 59 and total["wh0"] == 215 and total["sample"] == 23  # Y17, Z17, X17
    assert total["total_minutes"] == pytest.approx(
        2148 + 1764 + 860.3 + 3257.3 + 1745.8 + 930.1 + 1725.1 + 2856.1
    )
    assert total["total_mp"] == 22 + 20 + 23 + 26 + 23 + 18 + 27 + 24
    assert total["unfilled"] == 1


def test_data_hr_variance() -> None:
    """Data HR AH20 = (AG8 + AH8 + AW8 + BB8) - AG20 + BG8 + BL8: every MP entered that day
    (absence included) minus the HR total; VERA 2 Jul: (22 + 2 + 0 + 0) - 26 + 0 + 2 = 0."""
    vera = MENU_0702["VERA"][0]
    assert hr_variance(vera, 26) == 0
    parwati = MENU_0702["PARWATI"][0]
    assert hr_variance(parwati, 26) == 0  # (23 + 2 + 1) - 26
    assert hr_variance(vera, None) is None


def test_excel_has_no_special_project() -> None:
    """The user, 2026-12-23: Special project is gone, from Export Excel too."""
    headers = [text for group, header, _, _ in MENU_COLUMNS for text in (group, header)]
    headers += [header for header, _, _ in MANPOWER_COLUMNS]
    assert "SAMPLE REP/DEV" in headers
    assert not [text for text in headers if "SPECIAL" in text]
