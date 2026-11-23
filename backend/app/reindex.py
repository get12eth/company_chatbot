"""Re-embed every stored document from the original uploaded files.

Run it after changing EMBEDDING_MODEL, EMBEDDING_DIM or the embedding prefixes:

    python -m app.reindex                 # every business
    python -m app.reindex <business_id>   # one business (same vector size only)

If EMBEDDING_DIM changed, the vector column is resized first, which clears all chunks, so
this must run for every business. Original files are read from DATA_DIR/uploads.
"""
import sys
import uuid

from sqlalchemy import delete, func, select, text, update
from sqlalchemy.engine import Connection

from app.config import get_settings
from app.db import Chunk, init_db, session_scope
from app.services.ingestion import ingest_file


def _column_dimension(conn: Connection) -> int:
    return conn.execute(
        text(
            "SELECT atttypmod FROM pg_attribute "
            "WHERE attrelid = 'chunks'::regclass AND attname = 'embedding'"
        )
    ).scalar_one()


def main() -> None:
    init_db()
    settings = get_settings()
    only = sys.argv[1] if len(sys.argv) > 1 else None

    stmt = select(Chunk.business_id, Chunk.doc_id, func.min(Chunk.filename)).group_by(
        Chunk.business_id, Chunk.doc_id
    )
    if only:
        stmt = stmt.where(Chunk.business_id == only)
    with session_scope() as db:
        docs = db.execute(stmt).all()
        current_dim = _column_dimension(db.connection())

    fresh = False
    if current_dim != settings.embedding_dim:
        if only:
            sys.exit("EMBEDDING_DIM changed: run `python -m app.reindex` without an id so the column can be resized.")
        with session_scope() as db:
            db.execute(text("TRUNCATE chunks"))
            db.execute(text(f"ALTER TABLE chunks ALTER COLUMN embedding TYPE vector({int(settings.embedding_dim)})"))
            db.commit()
        fresh = True
        print(f"Resized vector column {current_dim} -> {settings.embedding_dim}")

    done = failed = 0
    for business_id, doc_id, filename in docs:
        files = list((settings.uploads_dir / business_id).glob(f"{doc_id}.*"))
        if not files:
            print(f"SKIP  {filename}: original file not found")
            failed += 1
            continue
        try:
            new_id = doc_id if fresh else uuid.uuid4().hex
            ingest_file(business_id, files[0], new_id, filename)
            if not fresh:  # swap old chunks for the new ones in one transaction
                with session_scope() as db:
                    db.execute(delete(Chunk).where(Chunk.doc_id == doc_id))
                    db.execute(update(Chunk).where(Chunk.doc_id == new_id).values(doc_id=doc_id))
                    db.commit()
            done += 1
            print(f"OK    {filename}")
        except Exception as exc:  # noqa: BLE001
            failed += 1
            print(f"FAIL  {filename}: {exc}")

    print(f"Reindexed {done} document(s), {failed} problem(s).")
    if fresh and failed:
        print("Documents that failed were removed by the resize; re-upload them.")


if __name__ == "__main__":
    main()
