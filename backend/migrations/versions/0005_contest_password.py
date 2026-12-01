"""Add optional password column to contests and contest_access verification table.

Revision ID: 0005_contest_password
Revises: 0004_problem_samples
Create Date: 2026-12-01
"""
from alembic import op

revision = "0005_contest_password"
down_revision = "0004_problem_samples"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute(
        """
        ALTER TABLE contests
        ADD COLUMN IF NOT EXISTS password VARCHAR(100) NULL;
        """
    )
    op.execute(
        """
        CREATE TABLE IF NOT EXISTS contest_access (
            contest_id INTEGER NOT NULL REFERENCES contests(id) ON DELETE CASCADE,
            user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
            verified_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
            PRIMARY KEY (contest_id, user_id)
        );
        """
    )
    op.execute(
        """
        CREATE INDEX IF NOT EXISTS idx_contest_access_user
        ON contest_access(user_id, contest_id);
        """
    )


def downgrade() -> None:
    op.execute("DROP TABLE IF EXISTS contest_access;")
    op.execute("ALTER TABLE contests DROP COLUMN IF EXISTS password;")
