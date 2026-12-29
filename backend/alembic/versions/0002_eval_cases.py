"""Add eval_cases table for the manager Evaluation Dashboard.

Revision ID: 0002_eval_cases
Revises: 0001_initial_schema
Create Date: 2026-12-22
"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa

revision: str = "0002_eval_cases"
down_revision: Union[str, None] = "0001_initial_schema"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    conn = op.get_bind()
    inspector = sa.inspect(conn)
    if not inspector.has_table("eval_cases"):
        op.create_table(
            "eval_cases",
            sa.Column("id", sa.String(length=32), primary_key=True),
            sa.Column(
                "business_id",
                sa.String(length=32),
                sa.ForeignKey("businesses.id", ondelete="CASCADE"),
                nullable=False,
            ),
            sa.Column("question", sa.Text(), nullable=False),
            sa.Column("expected_answer", sa.Text(), nullable=False),
            sa.Column("expected_source", sa.String(length=255), nullable=False, server_default=""),
            sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        )
    op.execute(
        sa.text(
            "CREATE INDEX IF NOT EXISTS ix_eval_cases_business_id "
            "ON eval_cases (business_id)"
        )
    )


def downgrade() -> None:
    op.drop_index("ix_eval_cases_business_id", table_name="eval_cases")
    op.drop_table("eval_cases")
