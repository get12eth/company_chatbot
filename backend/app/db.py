import uuid
from datetime import datetime, timezone
from typing import Iterator

from sqlalchemy import (
    BigInteger,
    Boolean,
    Computed,
    DateTime,
    Float,
    ForeignKey,
    Index,
    Integer,
    String,
    Text,
    UniqueConstraint,
    create_engine,
    text,
)
from pgvector.sqlalchemy import Vector
from sqlalchemy.dialects.postgresql import JSONB, TSVECTOR
from sqlalchemy.orm import DeclarativeBase, Mapped, Session, mapped_column, relationship, sessionmaker

from app.config import get_settings


def _id() -> str:
    return uuid.uuid4().hex


def _now() -> datetime:
    return datetime.now(timezone.utc)


class Base(DeclarativeBase):
    pass


class Business(Base):
    """One company or department: its assistant settings, its people and its documents."""

    __tablename__ = "businesses"

    id: Mapped[str] = mapped_column(String(32), primary_key=True, default=_id)
    slug: Mapped[str] = mapped_column(String(80), unique=True, index=True)
    name: Mapped[str] = mapped_column(String(120))

    # Assistant identity
    bot_name: Mapped[str] = mapped_column(String(40), default="Assistant")
    accent_color: Mapped[str] = mapped_column(String(7), default="#1f7a63")
    welcome_message: Mapped[str] = mapped_column(Text, default="")
    starter_questions: Mapped[list] = mapped_column(JSONB, default=list)

    # Behaviour
    tone: Mapped[str] = mapped_column(String(40), default="Professional")
    language: Mapped[str] = mapped_column(String(40), default="")
    instructions: Mapped[str] = mapped_column(Text, default="")
    fallback_message: Mapped[str] = mapped_column(Text, default="")
    top_k: Mapped[int] = mapped_column(Integer, default=4)
    temperature: Mapped[float] = mapped_column(Float, default=0.0)
    show_sources: Mapped[bool] = mapped_column(Boolean, default=True)

    # Access
    allow_signup: Mapped[bool] = mapped_column(Boolean, default=True)

    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_now)
    users: Mapped[list["User"]] = relationship(
        back_populates="business", cascade="all, delete-orphan", passive_deletes=True
    )


class User(Base):
    """role 'manager' runs the dashboard and documents; role 'member' can only chat."""

    __tablename__ = "users"
    __table_args__ = (
        UniqueConstraint("business_id", "username", name="uq_user_business_username"),
        # Dashboard sign-in has no business in the request, so manager usernames are global.
        Index("uq_manager_username", "username", unique=True, postgresql_where=text("role = 'manager'")),
    )

    id: Mapped[str] = mapped_column(String(32), primary_key=True, default=_id)
    business_id: Mapped[str] = mapped_column(
        ForeignKey("businesses.id", ondelete="CASCADE"), index=True
    )
    username: Mapped[str] = mapped_column(String(32))
    role: Mapped[str] = mapped_column(String(10), default="member")
    password_hash: Mapped[str] = mapped_column(String(255))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_now)

    business: Mapped[Business] = relationship(back_populates="users")


class Conversation(Base):
    """A signed-in user's chat with one business assistant."""

    __tablename__ = "conversations"
    __table_args__ = (Index("ix_conversation_user_updated", "user_id", "updated_at"),)

    id: Mapped[str] = mapped_column(String(32), primary_key=True, default=_id)
    business_id: Mapped[str] = mapped_column(
        ForeignKey("businesses.id", ondelete="CASCADE"), index=True
    )
    user_id: Mapped[str] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    title: Mapped[str] = mapped_column(String(160), default="New chat")
    messages: Mapped[list[dict]] = mapped_column(JSONB, default=list)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_now)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_now, onupdate=_now)


class Chunk(Base):
    """One searchable passage of an uploaded document, with its embedding (pgvector)
    and generated full-text search vector (tsvector) for hybrid search."""

    __tablename__ = "chunks"
    __table_args__ = (
        Index("ix_chunks_content_tsv", "content_tsv", postgresql_using="gin"),
        Index("ix_chunks_business_doc", "business_id", "doc_id"),
        Index(
            "ix_chunks_embedding_hnsw",
            "embedding",
            postgresql_using="hnsw",
            postgresql_ops={"embedding": "vector_cosine_ops"},
        ),
    )

    id: Mapped[int] = mapped_column(BigInteger, primary_key=True, autoincrement=True)
    business_id: Mapped[str] = mapped_column(
        ForeignKey("businesses.id", ondelete="CASCADE"), index=True
    )
    doc_id: Mapped[str] = mapped_column(String(32), index=True)
    filename: Mapped[str] = mapped_column(String(255))
    page: Mapped[int | None] = mapped_column(Integer, nullable=True)
    chunk_index: Mapped[int] = mapped_column(Integer)
    content: Mapped[str] = mapped_column(Text)
    content_tsv: Mapped[str] = mapped_column(
        TSVECTOR,
        Computed("to_tsvector('simple', coalesce(content, ''))", persisted=True),
    )
    embedding: Mapped[list[float]] = mapped_column(Vector(get_settings().embedding_dim))
    uploaded_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_now)


_engine = None
_SessionLocal: sessionmaker[Session] | None = None


def init_db() -> None:
    """Creates the engine and any missing tables. Use Alembic once the schema starts changing."""
    global _engine, _SessionLocal
    _engine = create_engine(get_settings().database_url, pool_pre_ping=True)
    _SessionLocal = sessionmaker(_engine, expire_on_commit=False)
    with _engine.begin() as conn:
        # Needs the pgvector extension (the docker-compose image includes it).
        conn.execute(text("CREATE EXTENSION IF NOT EXISTS vector"))
    Base.metadata.create_all(_engine)
    # Upgrade existing chunks tables that predate hybrid search.
    with _engine.begin() as conn:
        conn.execute(
            text(
                "ALTER TABLE chunks ADD COLUMN IF NOT EXISTS content_tsv tsvector "
                "GENERATED ALWAYS AS (to_tsvector('simple', coalesce(content, ''))) STORED"
            )
        )
        conn.execute(
            text(
                "CREATE INDEX IF NOT EXISTS ix_chunks_content_tsv "
                "ON chunks USING gin (content_tsv)"
            )
        )
        conn.execute(
            text(
                "CREATE INDEX IF NOT EXISTS ix_chunks_business_doc "
                "ON chunks (business_id, doc_id)"
            )
        )
        conn.execute(
            text(
                "CREATE INDEX IF NOT EXISTS ix_chunks_embedding_hnsw "
                "ON chunks USING hnsw (embedding vector_cosine_ops)"
            )
        )


def session_scope() -> Session:
    assert _SessionLocal is not None, "init_db() has not run"
    return _SessionLocal()


def get_db() -> Iterator[Session]:
    with session_scope() as db:
        yield db
