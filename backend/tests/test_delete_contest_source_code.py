"""Deleting a contest's code must leave every score, result and the scoreboard untouched."""
import os
import tempfile
import unittest
from datetime import datetime, timezone
from unittest.mock import MagicMock

from fastapi import HTTPException

from backend.app.api.v1.contests import delete_contest_source_code, get_scoreboard
from backend.app.api.v1.submissions import get_submission_detail, rejudge_submission
from backend.app.core.cache import app_cache
from backend.app.core.database import Database
from backend.app.core.storage import LocalFileStorage
from backend.app.services.submission_service import process_submission_job

CREATOR = {"id": 1, "roles": ["teacher"]}
OTHER_TEACHER = {"id": 2, "roles": ["teacher"]}
SCORE_COLUMNS = "id, user_id, problem_id, contest_id, status, verdict, score, max_score, execution_time_ms, created_at"


class TestDeleteContestSourceCode(unittest.TestCase):
    def setUp(self):
        app_cache.clear()
        self.addCleanup(app_cache.clear)
        self.tmpdir = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmpdir.cleanup)
        db = self.db = Database(f"sqlite:///{os.path.join(self.tmpdir.name, 'test.db')}")
        db.init_schema()
        self.storage = LocalFileStorage(os.path.join(self.tmpdir.name, "files"))
        for uid in (1, 2, 3):
            db.execute(
                "INSERT INTO users (id, username, email, password_hash) VALUES (%s, %s, %s, 'x')",
                (uid, f"u{uid}", f"u{uid}@example.com"),
            )
        db.execute("INSERT INTO problems (id, code, title) VALUES (1, 'A', 'A')")
        db.execute(
            "INSERT INTO testcases (id, problem_id, name, input_storage_key, output_storage_key) "
            "VALUES (1, 1, '01', 'i', 'o')"
        )
        for cid in (1, 2):
            db.execute(
                "INSERT INTO contests (id, title, start_time, end_time, created_by) "
                "VALUES (%s, 't', '2020-01-01T00:00:00+00:00', '2099-01-01T00:00:00+00:00', 1)",
                (cid,),
            )
            db.execute(
                "INSERT INTO contest_problems (contest_id, problem_id, label, points) VALUES (%s, 1, 'A', 100)", (cid,)
            )
        # 1-3: this contest, 4: another contest, 5: practice
        self._add(1, 1, "WA", 40)
        self._add(2, 1, "AC", 100)
        self._add(3, 1, "CE", 0, user_id=2)
        self._add(4, 2, "AC", 100)
        self._add(5, None, "AC", 100)
        self.request = MagicMock(headers={}, client=MagicMock(host="127.0.0.1"))

    def _add(self, sid, contest_id, verdict, score, user_id=3, status="COMPLETED", created=None):
        key = f"submissions/sub_{sid}.src"
        self.storage.put_bytes(key, b"code")
        self.db.execute(
            "INSERT INTO submissions (id, user_id, problem_id, contest_id, language, source_storage_key, "
            "source_size_bytes, status, verdict, score, compile_output, created_at) "
            "VALUES (%s, %s, 1, %s, 'cpp17', %s, 4, %s, %s, %s, 'code line', %s)",
            (sid, user_id, contest_id, key, status, verdict, score, created or f"2026-01-01T00:0{sid}:00+00:00"),
        )
        self.db.execute(
            "INSERT INTO submission_results (submission_id, testcase_id, verdict, score) VALUES (%s, 1, %s, %s)",
            (sid, verdict, score),
        )

    def _delete(self, user=CREATOR, confirm="XOA-CODE-1", storage=None):
        return delete_contest_source_code(1, self.request, confirm, user, self.db, storage or self.storage)

    def _snapshot(self):
        app_cache.clear()
        return (
            self.db.fetchall(f"SELECT {SCORE_COLUMNS} FROM submissions ORDER BY id"),
            self.db.fetchall("SELECT * FROM submission_results ORDER BY id"),
            get_scoreboard(1, CREATOR, self.db),
        )

    def _files(self):
        return sorted(os.listdir(os.path.join(self.tmpdir.name, "files", "submissions")))

    def test_only_the_code_of_this_contest_is_deleted(self):
        before = self._snapshot()
        self.assertEqual(self._delete()["deleted_count"], 3)
        self.assertEqual(self._snapshot(), before)
        self.assertEqual(self._files(), ["sub_4.src", "sub_5.src"])

        opened = get_submission_detail(2, CREATOR, self.db, self.storage)
        self.assertTrue(opened["code_deleted"])
        self.assertEqual((opened["source_code"], opened["score"], opened["verdict"]), ("", 100, "AC"))
        self.assertEqual(len(opened["results"]), 1)
        other = get_submission_detail(4, CREATOR, self.db, self.storage)
        self.assertEqual((other["code_deleted"], other["source_code"]), (False, "code"))
        self.assertEqual(self._delete()["deleted_count"], 0)

    def test_deleted_code_cannot_be_judged_again(self):
        self._delete()
        before = self._snapshot()
        with self.assertRaises(HTTPException) as ctx:
            rejudge_submission(2, CREATOR, self.db, self.storage)
        self.assertEqual(ctx.exception.status_code, 409)
        process_submission_job(2, self.db, self.storage)
        self.assertEqual(self._snapshot(), before)

    def test_failed_file_deletion_can_be_retried(self):
        broken = MagicMock()
        broken.delete.side_effect = OSError("offline")
        self.assertEqual(self._delete(storage=broken)["deleted_count"], 0)
        self.assertEqual(self._delete()["deleted_count"], 3)

    def test_refusals_delete_nothing(self):
        for kwargs, code in (({"user": OTHER_TEACHER}, 403), ({"confirm": "xoa"}, 400), ({"confirm": ""}, 400)):
            with self.assertRaises(HTTPException) as ctx:
                self._delete(**kwargs)
            self.assertEqual(ctx.exception.status_code, code)
        self._add(6, 1, "PENDING", 0, status="JUDGING", created=datetime.now(timezone.utc).isoformat())
        with self.assertRaises(HTTPException) as ctx:
            self._delete()
        self.assertEqual(ctx.exception.status_code, 409)
        self.assertEqual(len(self._files()), 6)


if __name__ == "__main__":
    unittest.main()
