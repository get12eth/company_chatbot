"""Initial schema with hybrid search, HNSW index, recovery codes, and feedback.

Revision ID: 0001_initial_schema
Revises:
Create Date: 2026-12-22
"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa

from app.db import Base

revision: str = "0001_initial_schema"
down_revision: Union[str, None] = None
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    conn = op.get_bind()
    op.execute(sa.text("CREATE EXTENSION IF NOT EXISTS vector"))
    # Creates any missing tables (safe on both fresh and pre-existing databases).
    Base.metadata.create_all(bind=conn)

    # Ensure pre-Alembic databases receive columns and indexes added before migration tracking.
    op.execute(
        sa.text(
            "ALTER TABLE chunks ADD COLUMN IF NOT EXISTS content_tsv tsvector "
            "GENERATED ALWAYS AS (to_tsvector('simple', coalesce(content, ''))) STORED"
        )
    )
    op.execute(
        sa.text(
            "CREATE INDEX IF NOT EXISTS ix_chunks_content_tsv "
            "ON chunks USING gin (content_tsv)"
        )
    )
    op.execute(
        sa.text(
            "CREATE INDEX IF NOT EXISTS ix_chunks_business_doc "
            "ON chunks (business_id, doc_id)"
        )
    )
    op.execute(
        sa.text(
            "CREATE INDEX IF NOT EXISTS ix_chunks_embedding_hnsw "
            "ON chunks USING hnsw (embedding vector_cosine_ops)"
        )
    )
    op.execute(
        sa.text(
            "ALTER TABLE users ADD COLUMN IF NOT EXISTS recovery_code_hash VARCHAR(255)"
        )
    )


def downgrade() -> None:
    op.drop_table("feedback")
    op.drop_table("chunks")
    op.drop_table("conversations")
    op.drop_table("users")
    op.drop_table("businesses")
