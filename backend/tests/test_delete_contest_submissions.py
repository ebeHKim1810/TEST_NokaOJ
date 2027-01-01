"""Clearing a contest's code removes its submissions, results and files, and nothing else."""
import os
import tempfile
import unittest
from datetime import datetime, timezone
from unittest.mock import MagicMock

from fastapi import HTTPException

from backend.app.api.v1.contests import delete_contest_submissions
from backend.app.core.database import Database
from backend.app.core.storage import LocalFileStorage

CREATOR = {"id": 1, "roles": ["teacher"]}
OTHER_TEACHER = {"id": 2, "roles": ["teacher"]}


class TestDeleteContestSubmissions(unittest.TestCase):
    def setUp(self):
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
        # 1-12: this contest, 13: another contest, 14: practice
        for sid in range(1, 15):
            contest_id = 1 if sid <= 12 else 2 if sid == 13 else None
            self._add(sid, contest_id)
        self.request = MagicMock(headers={}, client=MagicMock(host="127.0.0.1"))

    def _add(self, sid, contest_id, status="COMPLETED", created="2026-01-01T00:00:00+00:00"):
        key = f"submissions/sub_{sid}.src"
        self.storage.put_bytes(key, b"code")
        self.db.execute(
            "INSERT INTO submissions (id, user_id, problem_id, contest_id, language, source_storage_key, status, created_at) "
            "VALUES (%s, 3, 1, %s, 'cpp17', %s, %s, %s)",
            (sid, contest_id, key, status, created),
        )
        self.db.execute(
            "INSERT INTO submission_results (submission_id, testcase_id, verdict) VALUES (%s, 1, 'AC')", (sid,)
        )

    def _delete(self, user=CREATOR, confirm="XOA-CODE-1"):
        return delete_contest_submissions(1, self.request, confirm, user, self.db, self.storage)

    def _ids(self, sql):
        return sorted(r["id"] for r in self.db.fetchall(sql))

    def test_removes_rows_results_and_files_of_this_contest_only(self):
        self.assertEqual(self._delete()["deleted_count"], 12)
        self.assertEqual(self._ids("SELECT id FROM submissions"), [13, 14])
        self.assertEqual(self._ids("SELECT submission_id AS id FROM submission_results"), [13, 14])
        files = sorted(os.listdir(os.path.join(self.tmpdir.name, "files", "submissions")))
        self.assertEqual(files, ["sub_13.src", "sub_14.src"])
        self.assertEqual(self._delete()["deleted_count"], 0)

    def test_refusals_delete_nothing(self):
        for kwargs, code in (({"user": OTHER_TEACHER}, 403), ({"confirm": "xoa"}, 400), ({"confirm": ""}, 400)):
            with self.assertRaises(HTTPException) as ctx:
                self._delete(**kwargs)
            self.assertEqual(ctx.exception.status_code, code)
        self._add(20, 1, status="JUDGING", created=datetime.now(timezone.utc).isoformat())
        with self.assertRaises(HTTPException) as ctx:
            self._delete()
        self.assertEqual(ctx.exception.status_code, 409)
        self.assertEqual(len(self._ids("SELECT id FROM submissions")), 15)


if __name__ == "__main__":
    unittest.main()
