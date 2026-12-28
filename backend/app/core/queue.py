"""Judge Job Queue abstraction: Redis in production, semaphore-throttled threads in stateless/cloud dev & inline in tests."""
import gc
import itertools
import json
import logging
import threading
from contextlib import contextmanager
from datetime import datetime, timezone
from typing import Dict, Iterator, Optional

from backend.app.core.cache import invalidate_contest_scoreboard_cache, invalidate_submission_caches
from backend.app.core.config import get_settings
from backend.app.core.contest_events import notify_contest_standings_updated
from backend.app.core.database import Database
from backend.app.core.storage import BaseStorage

logger = logging.getLogger("noka.queue")

_semaphore_lock = threading.Lock()
_judge_semaphore: Optional[threading.BoundedSemaphore] = None
_judge_semaphore_limit: Optional[int] = None


# Unfinished submissions of this process in arrival order (ticket -> submission id).
_tickets = itertools.count()
_unfinished: Dict[int, int] = {}
_unfinished_lock = threading.Lock()


def submissions_ahead(submission_id: int) -> Optional[int]:
    """How many submissions are to be finished before this one; None if it is not in the queue."""
    with _unfinished_lock:
        for ahead, queued_id in enumerate(_unfinished.values()):
            if queued_id == submission_id:
                return ahead
    return None


def _join_queue(submission_id: int) -> int:
    with _unfinished_lock:
        ticket = next(_tickets)
        _unfinished[ticket] = submission_id
    return ticket


def _leave_queue(ticket: int) -> None:
    with _unfinished_lock:
        _unfinished.pop(ticket, None)


def get_judge_semaphore() -> threading.BoundedSemaphore:
    """
    Returns a process-wide BoundedSemaphore limiting concurrent Judge executions
    (g++ compilations + sandbox runs) to JUDGE_MAX_CONCURRENT_THREADS (default: 1).
    Prevents OOMKilled crashes on memory-constrained 512 MB containers when 20-30
    students submit C++ code simultaneously.
    """
    global _judge_semaphore, _judge_semaphore_limit
    limit = max(1, int(get_settings().judge_max_concurrent_threads))
    with _semaphore_lock:
        if _judge_semaphore is None or _judge_semaphore_limit != limit:
            _judge_semaphore = threading.BoundedSemaphore(limit)
            _judge_semaphore_limit = limit
        return _judge_semaphore


def reset_judge_semaphore() -> None:
    """Resets the cached semaphore (used in tests when env config changes)."""
    global _judge_semaphore, _judge_semaphore_limit
    with _semaphore_lock:
        _judge_semaphore = None
        _judge_semaphore_limit = None


@contextmanager
def judge_execution_slot() -> Iterator[None]:
    """Serializes/throttles heavy compile+run work across submit, run-sample, and generator."""
    sem = get_judge_semaphore()
    sem.acquire()
    try:
        yield
    finally:
        sem.release()
        gc.collect()


def _run_serialized_submission(
    submission_id: int,
    db: Database,
    storage: BaseStorage,
) -> None:
    from backend.app.services.submission_service import process_submission_job

    with judge_execution_slot():
        try:
            process_submission_job(submission_id, db, storage)
        except Exception as exc:
            logger.exception("Failed judging submission #%s: %s", submission_id, exc)
            try:
                db.execute(
                    """
                    UPDATE submissions
                    SET status = 'COMPLETED',
                        verdict = 'IE',
                        compile_output = %s,
                        judged_at = %s
                    WHERE id = %s AND status != 'COMPLETED'
                    """,
                    (f"Internal Judge Error: {exc}", datetime.now(timezone.utc).isoformat(), submission_id),
                )
                invalidate_submission_caches()
                sub_row = db.fetchone(
                    "SELECT contest_id FROM submissions WHERE id = %s", (submission_id,)
                )
                if sub_row and sub_row.get("contest_id") is not None:
                    invalidate_contest_scoreboard_cache(int(sub_row["contest_id"]))
                    notify_contest_standings_updated(int(sub_row["contest_id"]))
            except Exception:
                logger.exception("Failed marking submission #%s as IE.", submission_id)


def _run_queued_submission(
    ticket: int, submission_id: int, db: Database, storage: BaseStorage
) -> None:
    try:
        _run_serialized_submission(submission_id, db, storage)
    finally:
        _leave_queue(ticket)


def enqueue_submission_job(
    submission_id: int,
    db: Database,
    storage: BaseStorage,
) -> str:
    """
    Dispatches a submission to the independent Judge Worker via Redis queue in production.
    In stateless single-container deployments (e.g. Railway Free 512 MB RAM) or local dev
    where Redis/external worker is not used, runs in a background thread strictly throttled
    by JUDGE_MAX_CONCURRENT_THREADS (default: 1) so queued submissions never cause OOM.
    """
    settings = get_settings()
    mode = settings.judge_dispatch_mode

    if mode in ("auto", "redis") and settings.redis_url:
        try:
            import redis  # type: ignore

            client = redis.Redis.from_url(settings.redis_url, decode_responses=True)
            client.rpush("noka:judge:submissions", json.dumps({"submission_id": submission_id}))
            return "redis"
        except Exception:
            if mode == "redis":
                raise

    if mode == "inline" or settings.app_env == "test":
        _run_serialized_submission(submission_id, db, storage)
        return "inline"

    ticket = _join_queue(submission_id)
    t = threading.Thread(
        target=_run_queued_submission,
        args=(ticket, submission_id, db, storage),
        daemon=True,
        name=f"judge-sub-{submission_id}",
    )
    try:
        t.start()
    except RuntimeError:
        _leave_queue(ticket)
        raise
    return "thread"


def requeue_unfinished_submissions(db: Database, storage: BaseStorage) -> int:
    """Re-dispatches submissions left PENDING/JUDGING when the previous process stopped (deploy, reboot)."""
    rows = db.fetchall("SELECT id FROM submissions WHERE status != 'COMPLETED' ORDER BY id ASC")
    for row in rows:
        enqueue_submission_job(int(row["id"]), db, storage)
    if rows:
        logger.warning("Re-queued %d unfinished submission(s) after restart.", len(rows))
    return len(rows)
