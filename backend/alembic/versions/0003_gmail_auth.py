"""add gmail verification and password reset columns to users

Revision ID: 0003_gmail_auth
Revises: 0002_eval_cases
Create Date: 2026-12-25 14:15:00
"""

from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

revision: str = "0003_gmail_auth"
down_revision: Union[str, Sequence[str], None] = "0002_eval_cases"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    conn = op.get_bind()
    existing_cols = {c["name"] for c in sa.inspect(conn).get_columns("users")}
    if "email" not in existing_cols:
        op.add_column("users", sa.Column("email", sa.String(length=255), nullable=True))
    if "email_verified" not in existing_cols:
        op.add_column(
            "users",
            sa.Column("email_verified", sa.Boolean(), nullable=False, server_default=sa.true()),
        )
    if "email_verify_token_hash" not in existing_cols:
        op.add_column("users", sa.Column("email_verify_token_hash", sa.String(length=255), nullable=True))
    if "email_verify_expires_at" not in existing_cols:
        op.add_column("users", sa.Column("email_verify_expires_at", sa.DateTime(timezone=True), nullable=True))
    if "reset_token_hash" not in existing_cols:
        op.add_column("users", sa.Column("reset_token_hash", sa.String(length=255), nullable=True))
    if "reset_token_expires_at" not in existing_cols:
        op.add_column("users", sa.Column("reset_token_expires_at", sa.DateTime(timezone=True), nullable=True))
    op.execute(sa.text("CREATE INDEX IF NOT EXISTS ix_users_email ON users (email)"))


def downgrade() -> None:
    op.drop_index("ix_users_email", table_name="users")
    op.drop_column("users", "reset_token_expires_at")
    op.drop_column("users", "reset_token_hash")
    op.drop_column("users", "email_verify_expires_at")
    op.drop_column("users", "email_verify_token_hash")
    op.drop_column("users", "email_verified")
    op.drop_column("users", "email")
