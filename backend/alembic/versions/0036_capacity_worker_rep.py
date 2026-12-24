"""Kapasitas line per operator: Sample rep / dev as a Bagian (the user, 2026-12-23).

A worker counts in SAMPLE REP/DEV from the MULAI to the SELESAI of a kanban job with ACCOUNT SAMPLE
(`capacity_report.scanned_workers`), so in Detail operator the leader may also put a worker
there (`grp` 'rep').

Revision ID: 0036
Revises: 0035
Create Date: 2026-12-23
"""

from alembic import op

revision = "0036"
down_revision = "0035"
branch_labels = None
depends_on = None

_GROUPS = "'mp_rajut', 'mp_linking', 'mp_finishing', 'mp_qc_leader', 'nft', 'none'"


def _check(groups: str) -> None:
    op.execute(
        "ALTER TABLE capacity_workers DROP CONSTRAINT IF EXISTS capacity_workers_grp_check,"
        f" ADD CONSTRAINT capacity_workers_grp_check CHECK (grp IN ({groups}))"
    )


def upgrade() -> None:
    _check(_GROUPS + ", 'rep'")


def downgrade() -> None:
    op.execute("UPDATE capacity_workers SET grp = NULL WHERE grp = 'rep'")
    _check(_GROUPS)
