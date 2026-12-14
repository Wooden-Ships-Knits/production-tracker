"""Kapasitas line: the OutputFinal sheet Menu (actual vs capacity per line per day).

- capacity_lines: the lines of the sheet (kanban LINE texts, also lines without stations here),
  their short codes (SV = VERA ...) and divisors (NULL = the setting): SELMA / SRI / ASTIN use 190
  for the line and 180 for the extra groups, DEV 212 and its SAMPLE REP x0.8, as in the workbook.
- line_capacity_days: per factory date and line, the cells typed in (manpower per process,
  absence, working hours, the four extra groups, service, output sample rep, QC sample dev, a debt
  typed over the automatic one). Typed over like the sheet (not append-only); every write records
  a change.
- line_hr_manpower: Data HR, the HR manpower per line and process (+ mechanic).
- standard_minutes: sheet MINUTE PRODUCE (product code, description, minutes per process, grand
  total), replaced on every import.
- settings capacity_divisor (212.5), capacity_rep_divisor (230), capacity_qty_mp_divisor (212),
  capacity_qty_mp_factor (0.9).

Spec docs/superpowers/specs/2026-12-14-line-capacity-design.md.

Revision ID: 0024
Revises: 0023
Create Date: 2026-12-14
"""

import json

import sqlalchemy as sa

from alembic import op

revision = "0024"
down_revision = "0023"
branch_labels = None
depends_on = None

# code, short code, sort order, divisor, nft, fin, sp, rep divisor, rep factor (sheet Menu, 2 Jul
# 2026, rows 8-16, and its line legend in X1). Kept here, not in master_data: a migration must not
# change when that file does.
LINES = [
    ("VERA", "SV", 1, None, None, None, None, None, None),
    ("IMA", "SI", 2, None, None, None, None, None, None),
    ("PARWATI", "SP", 3, None, None, None, None, None, None),
    ("RINCE", "SR1", 4, None, None, None, None, None, None),
    ("RUPI", "SR2", 5, None, None, None, None, None, None),
    ("SELMA", "SS1", 6, 190, 180, 180, 180, None, None),
    ("SRI", "SS2", 7, 190, 180, 180, 180, None, None),
    ("ASTIN", "SA", 8, 190, 180, 180, 180, None, None),
    ("DEV", None, 9, None, 212, 212, None, None, 0.8),
]

SETTINGS = {
    "capacity_divisor": 212.5,
    "capacity_rep_divisor": 230,
    "capacity_qty_mp_divisor": 212,
    "capacity_qty_mp_factor": 0.9,
}

_NUM = "numeric(12, 4)"


def upgrade() -> None:
    op.execute(
        f"""
        CREATE TABLE capacity_lines (
            code text PRIMARY KEY CHECK (code = norm_text(code) AND code <> ''),
            short_code text,
            sort_order integer NOT NULL DEFAULT 100,
            divisor {_NUM} CHECK (divisor > 0),
            nft_divisor {_NUM} CHECK (nft_divisor > 0),
            fin_divisor {_NUM} CHECK (fin_divisor > 0),
            sp_divisor {_NUM} CHECK (sp_divisor > 0),
            rep_divisor {_NUM} CHECK (rep_divisor > 0),
            rep_factor {_NUM} CHECK (rep_factor > 0)
        );

        CREATE TABLE line_capacity_days (
            day date NOT NULL,
            line_code text NOT NULL REFERENCES capacity_lines (code),
            service {_NUM},
            mp_rajut {_NUM},
            mp_linking {_NUM},
            mp_finishing {_NUM},
            mp_qc_leader {_NUM},
            mp_absent {_NUM},
            hours {_NUM},
            debt_override {_NUM},
            output_sample_rep {_NUM},
            nft_mp {_NUM},
            nft_hours {_NUM},
            fin_mp {_NUM},
            fin_hours {_NUM},
            sp_mp {_NUM},
            sp_hours {_NUM},
            rep_mp {_NUM},
            rep_hours {_NUM},
            qc_sample_dev {_NUM},
            updated_at timestamptz NOT NULL DEFAULT now(),
            updated_by text,
            PRIMARY KEY (day, line_code)
        );
        CREATE INDEX line_capacity_days_line ON line_capacity_days (line_code, day);

        CREATE TABLE line_hr_manpower (
            line_code text PRIMARY KEY REFERENCES capacity_lines (code),
            rajut {_NUM},
            linking {_NUM},
            finishing {_NUM},
            qc_leader {_NUM},
            total {_NUM},
            mechanic {_NUM},
            updated_at timestamptz NOT NULL DEFAULT now(),
            updated_by text
        );

        CREATE TABLE standard_minutes (
            row_no integer PRIMARY KEY,
            product_code text,
            description text NOT NULL,
            norm_code text,
            norm_description text NOT NULL,
            process_minutes jsonb NOT NULL DEFAULT '{{}}',
            total_minutes {_NUM} NOT NULL,
            imported_at timestamptz NOT NULL DEFAULT now(),
            imported_by text
        );
        CREATE INDEX standard_minutes_code ON standard_minutes (norm_code, row_no);
        CREATE INDEX standard_minutes_description ON standard_minutes (norm_description, row_no);
        """
    )
    conn = op.get_bind()
    for code, short, order, div, nft, fin, sp, rep, factor in LINES:
        conn.execute(
            sa.text(
                "INSERT INTO capacity_lines (code, short_code, sort_order, divisor, nft_divisor,"
                " fin_divisor, sp_divisor, rep_divisor, rep_factor)"
                " VALUES (:c, :s, :o, :d, :n, :f, :p, :r, :x)"
            ),
            {
                "c": code,
                "s": short,
                "o": order,
                "d": div,
                "n": nft,
                "f": fin,
                "p": sp,
                "r": rep,
                "x": factor,
            },
        )
    for key, value in SETTINGS.items():
        conn.execute(
            sa.text(
                "INSERT INTO settings (key, value) VALUES (:k, CAST(:v AS jsonb))"
                " ON CONFLICT (key) DO NOTHING"
            ),
            {"k": key, "v": json.dumps(value)},
        )


def downgrade() -> None:
    op.execute(
        """
        DROP TABLE standard_minutes;
        DROP TABLE line_hr_manpower;
        DROP TABLE line_capacity_days;
        DROP TABLE capacity_lines;
        DELETE FROM settings WHERE key IN ('capacity_divisor', 'capacity_rep_divisor',
            'capacity_qty_mp_divisor', 'capacity_qty_mp_factor');
        """
    )
