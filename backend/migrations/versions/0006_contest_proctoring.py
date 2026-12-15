"""Add proctoring_config JSONB column to contests and contest_proctoring_logs table.

Revision ID: 0006_contest_proctoring
Revises: 0005_contest_password
Create Date: 2026-12-15
"""
from alembic import op

revision = "0006_contest_proctoring"
down_revision = "0005_contest_password"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute(
        """
        ALTER TABLE contests
        ADD COLUMN IF NOT EXISTS proctoring_config JSONB NOT NULL DEFAULT '{}'::jsonb;
        """
    )
    op.execute(
        """
        CREATE TABLE IF NOT EXISTS contest_proctoring_logs (
            id SERIAL PRIMARY KEY,
            contest_id INTEGER NOT NULL REFERENCES contests(id) ON DELETE CASCADE,
            user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
            event_type VARCHAR(48) NOT NULL,
            duration_seconds INTEGER NOT NULL DEFAULT 0,
            device_info TEXT NOT NULL DEFAULT '',
            details TEXT NOT NULL DEFAULT '',
            created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP
        );
        """
    )
    op.execute(
        """
        CREATE INDEX IF NOT EXISTS idx_proctoring_logs_contest_user
        ON contest_proctoring_logs(contest_id, user_id);
        """
    )
    op.execute(
        """
        CREATE INDEX IF NOT EXISTS idx_proctoring_logs_created_at
        ON contest_proctoring_logs(created_at);
        """
    )


def downgrade() -> None:
    op.execute("DROP TABLE IF EXISTS contest_proctoring_logs;")
    op.execute("ALTER TABLE contests DROP COLUMN IF EXISTS proctoring_config;")
