"""Add enable_autocomplete boolean column to problems table.

Revision ID: 0007_problem_autocomplete
Revises: 0006_contest_proctoring
Create Date: 2026-12-15
"""
from alembic import op

revision = "0007_problem_autocomplete"
down_revision = "0006_contest_proctoring"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute(
        """
        ALTER TABLE problems
        ADD COLUMN IF NOT EXISTS enable_autocomplete BOOLEAN NOT NULL DEFAULT TRUE;
        """
    )


def downgrade() -> None:
    op.execute("ALTER TABLE problems DROP COLUMN IF EXISTS enable_autocomplete;")
