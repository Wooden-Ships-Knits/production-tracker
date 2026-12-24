"""Output per jam ST5 (spec docs/superpowers/specs/2026-12-18-st5-hourly-design.md): the
infashion-v2 dashboard's cards (Target hari ini, Target saat ini, Diterima ST5, Proyeksi output)
and its receipts per hour against the previous work day and last week's average, from this app's
own data (the user, 2026-12-18).

Targets are Kapasitas line's per line (`capacity_report`), spread over the line's work hours. The
work day starts at the setting `work_start` and skips `work_breaks`; a line's day ends when its
effective hours reach its Working Hour, so each line ends at its own time. Only this report uses
them: worker time keeps no shift (`worktime`). A work day of a line is a day its Kapasitas line is
filled in. Receipts are `output_report.receipt_rows` (net of corrections, by the job's kanban line).
"""

import math
from collections import defaultdict
from collections.abc import Collection, Iterable
from dataclasses import dataclass
from datetime import date, datetime, timedelta
from typing import Any

from sqlalchemy.orm import Session

from app import capacity_report
from app.clock import app_tz
from app.deps import get_setting
from app.output_report import receipt_rows
from app.summary import EMPTY_GROUP, local_day_bounds

# The previous work day is looked for this far back.
PREVIOUS_LOOKBACK_DAYS = 31
# Hours drawn when no line has a Working Hour on the day.
DEFAULT_SPAN_HOURS = 8
# The chart always runs at least to the 18.00 hour (the user, 2026-12-18), even when every
# line's day ends earlier; those hours are no work hour, so they get no average.
LAST_HOUR_SHOWN = 18


def minute_of(text: str) -> int:
    """ "07:30" -> 450."""
    hours, minutes = text.split(":")
    return int(hours) * 60 + int(minutes)


@dataclass(frozen=True)
class WorkTime:
    """The work day's start and its breaks, in minutes of the factory day."""

    start: int
    breaks: tuple[tuple[int, int], ...]

    @classmethod
    def of(cls, start: str, breaks: Iterable[Iterable[str]]) -> "WorkTime":
        s = minute_of(start)
        spans = sorted((minute_of(a), minute_of(b)) for a, b in breaks)
        return cls(s, tuple((max(a, s), b) for a, b in spans if b > s and b > a))

    def effective(self, at: float, cap: float) -> float:
        """Minutes worked from the start to minute `at`, breaks left out, at most `cap`."""
        if at <= self.start:
            return 0.0
        gone = at - self.start - sum(max(0.0, min(b, at) - a) for a, b in self.breaks if a < at)
        return max(0.0, min(gone, cap))

    def end(self, cap: float) -> float:
        """The minute the effective minutes reach `cap` (breaks skipped)."""
        at, left = float(self.start), cap
        for a, b in self.breaks:
            if a > at:
                if a - at >= left:
                    return at + left
                left -= a - at
            at = max(at, float(b))
        return at + left

    def in_break(self, at: float) -> bool:
        return any(a <= at < b for a, b in self.breaks)


def work_time(session: Session) -> WorkTime:
    return WorkTime.of(get_setting(session, "work_start"), get_setting(session, "work_breaks"))


def _hour_overlaps(hour: int, start: float, end: float) -> bool:
    return hour * 60 < end and hour * 60 + 60 > start


def _week_before(day: date) -> tuple[date, date]:
    """Monday to Sunday of the week before `day`'s week."""
    monday = day - timedelta(days=day.weekday())
    return monday - timedelta(days=7), monday - timedelta(days=1)


def _hour_target(
    work: WorkTime, hour: int, capacity: float | None, hours: float | None
) -> float | None:
    """The line's capacity spread over its effective minutes: its part in `hour` (0 in a break or
    after the line's day); none without a capacity."""
    if capacity is None or not hours:
        return None
    cap = hours * 60
    worked = work.effective((hour + 1) * 60, cap) - work.effective(hour * 60, cap)
    return capacity * worked / cap


def _ratio(a: float | None, b: float | None) -> float | None:
    return a / b if a is not None and b else None


def st5_hourly(
    session: Session,
    day: date,
    line: str | None,
    now: datetime,
    lines: Collection[str] | None = None,
) -> dict[str, Any]:
    """GET /api/v1/report/st5-hourly: the cards and the hours of one factory date, at `now`. One
    `line`, or several `lines` (Layar TV's choice, the user, 2026-12-23); neither = every line."""
    only = {line} if line is not None else (set(lines) if lines else None)
    tz = app_tz()
    local_now = now.astimezone(tz)
    today = local_now.date()
    at = (
        local_now.hour * 60 + local_now.minute + local_now.second / 60
        if day == today
        else (24 * 60 if day < today else 0)
    )
    work = work_time(session)
    week_from, week_to = _week_before(day)
    first = min(day - timedelta(days=PREVIOUS_LOOKBACK_DAYS), week_from)

    # Work hours of every filled line and day in the range, in this report's scope.
    _, days, _ = capacity_report.capacity_days(session, day, day)
    rows = [r for r in days[day] if only is None or r["line"] in only]
    known = {r["line"] for r in days[day]}
    hours_of = {
        key: h
        for key, h in capacity_report.filled_hours(session, first, day).items()
        if (only is None or key[1] in only) and key[1] in known
    }
    ends: dict[date, float] = {}
    for (d, _code), h in hours_of.items():
        ends[d] = max(ends.get(d, 0.0), work.end(h * 60))

    # Receipts per (date, hour) and, for the day, per line.
    start, _ = local_day_bounds(first)
    _, end = local_day_bounds(day)
    # A job's kanban line counts as the lines of Kapasitas line it stands for, a tandem's pieces
    # shared by its two lines (capacity_report.line_shares); any other text as it is.
    per_hour: dict[date, list[float]] = defaultdict(lambda: [0.0] * 24)
    by_line: dict[str, float] = defaultdict(float)
    line_hours: dict[str, list[float]] = defaultdict(lambda: [0.0] * 24)
    last_at: datetime | None = None
    codes = capacity_report.capacity_codes(session)
    for r in receipt_rows(session, start, end, None):
        shares = capacity_report.line_shares(r.line_code, codes) or [
            (str(r.line_code or EMPTY_GROUP), 1.0)
        ]
        if only is not None:
            shares = [(code, share) for code, share in shares if code in only]
            if not shares:
                continue
        local = r.at.astimezone(tz)
        qty = int(r.qty or 0)
        per_hour[local.date()][local.hour] += qty * sum(share for _, share in shares)
        if local.date() == day:
            for code, share in shares:
                by_line[code] += qty * share
                line_hours[code][local.hour] += qty * share
            if r.kind == "SCAN" and (last_at is None or r.at > last_at):
                last_at = r.at

    # The hours shown: from the work start to the latest line's end, at least to 18.00, and every
    # hour with a receipt.
    first_hour = work.start // 60
    last_hour = (
        math.ceil(ends[day] / 60) - 1 if day in ends else first_hour + DEFAULT_SPAN_HOURS - 1
    )
    busy = [h for h, q in enumerate(per_hour[day]) if q]
    lo = min([first_hour, *busy])
    hi = min(23, max([last_hour, LAST_HOUR_SHOWN, *busy]))
    running = int(at // 60) if day == today else None
    shown_hours = range(lo, hi + 1)
    reached = [day < today or (day == today and h <= (running or 0)) for h in shown_hours]

    # The cards, line by line.
    lines_out = []
    target_day = target_now = projection = 0.0
    received_cap = 0.0
    minutes = avail = 0.0
    any_capacity = any_effective = False
    effective_max = 0.0
    for r in rows:
        hours = capacity_report.work_hours(r["inputs"]) if r["filled"] else None
        got = by_line.get(r["line"], 0)
        eff = work.effective(at, hours * 60) / 60 if hours else 0.0
        effective_max = max(effective_max, eff)
        capacity = r["capacity"]
        line_now = line_projection = None
        if capacity is not None and hours:
            any_capacity = True
            line_now = capacity * eff / hours
            target_day += capacity
            target_now += line_now
            received_cap += got
            if eff > 0:
                any_effective = True
                line_projection = got / eff * hours
                projection += line_projection
        # %EFICIENT of Kapasitas line, over the minutes available so far.
        line_eff: float | None = None
        if r["total_mp"] and r["inputs"].get("hours") and eff > 0:
            minutes += r["total_minutes"]
            avail += r["total_mp"] * eff * 60
            line_eff = r["total_minutes"] / (r["total_mp"] * eff * 60)
        # Every line of Kapasitas line, filled in or not: the Progress produksi table lists them all
        # (the user, 2026-12-18).
        lines_out.append(
            {
                "line": r["line"],
                "capacity": capacity,
                "hours": hours,
                "effective_hours": eff,
                "target_now": line_now,
                "received": got,
                "projection": line_projection,
                "mp": r["total_mp"] if r["filled"] else None,
                "efficiency": line_eff,
                # The Layar TV board (the user, 2026-12-22): the line's receipts in each hour shown
                # (null for an hour still to come) and its capacity's share of the hour.
                "by_hour": [
                    line_hours[r["line"]][h] if seen else None
                    for h, seen in zip(shown_hours, reached, strict=True)
                ],
                "hour_targets": [_hour_target(work, h, capacity, hours) for h in shown_hours],
            }
        )
    received = sum(by_line.values())
    no_capacity = [
        {"line": name, "received": qty}
        for name, qty in sorted(by_line.items())
        if qty and not any(o["line"] == name and o["capacity"] is not None for o in lines_out)
    ]

    # The hours: receipts, the previous work day, last week's average.
    work_days = sorted(ends)
    previous = next(
        (d for d in reversed(work_days) if d < day and (day - d).days <= PREVIOUS_LOOKBACK_DAYS),
        None,
    )
    week_days = [d for d in work_days if week_from <= d <= week_to]
    hours_out = []
    for h in shown_hours:
        gone = day < today or (day == today and h < (running or 0))
        shown = gone or h == running
        actual = per_hour[day][h] if shown else None
        prev = per_hour[previous][h] if previous is not None else None
        change = actual - prev if gone and actual is not None and prev is not None else None
        counted = [d for d in week_days if _hour_overlaps(h, work.start, ends[d])]
        average = sum(per_hour[d][h] for d in counted) / len(counted) if counted else None
        hours_out.append(
            {
                "hour": h,
                "actual": actual,
                "running": h == running,
                "gone": gone,
                "previous": prev,
                "change": change,
                "average": average,
                "average_days": len(counted),
            }
        )

    return {
        "as_of": now,
        "date": day,
        "line": line,
        "today": day == today,
        "work_start": get_setting(session, "work_start"),
        "work_breaks": get_setting(session, "work_breaks"),
        "effective_hours": effective_max,
        "in_break": day == today and work.in_break(at),
        "target_day": target_day if any_capacity else None,
        "target_now": target_now if any_capacity else None,
        "received": received,
        "received_capacity_lines": received_cap,
        "achievement": _ratio(received_cap, target_now) if any_capacity else None,
        "efficiency": _ratio(minutes, avail),
        "projection": projection if any_capacity and any_effective else None,
        "projection_ratio": (
            _ratio(projection, target_day) if any_capacity and any_effective else None
        ),
        "lines": lines_out,
        "no_capacity": no_capacity,
        "last_receipt_at": last_at,
        "previous_day": previous,
        "week_from": week_from,
        "week_to": week_to,
        "week_days": len(week_days),
        "hours": hours_out,
    }
