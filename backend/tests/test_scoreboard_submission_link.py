"""Each scoreboard cell links to the submission its score comes from."""
import os
import tempfile
import unittest

from backend.app.api.v1.contests import get_scoreboard
from backend.app.api.v1.submissions import list_submissions
from backend.app.core.cache import app_cache
from backend.app.core.database import Database

TEACHER = {"id": 1, "roles": ["teacher"]}


class TestScoreboardSubmissionLink(unittest.TestCase):
    def setUp(self):
        app_cache.clear()
        self.addCleanup(app_cache.clear)
        self.tmpdir = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmpdir.cleanup)
        db = self.db = Database(f"sqlite:///{os.path.join(self.tmpdir.name, 'test.db')}")
        db.init_schema()
        for uid, name in ((1, "teacher"), (2, "an"), (3, "binh")):
            db.execute(
                "INSERT INTO users (id, username, email, password_hash) VALUES (%s, %s, %s, 'x')",
                (uid, name, f"{name}@example.com"),
            )
        db.execute("INSERT INTO problems (id, code, title) VALUES (1, 'A', 'A')")
        db.execute(
            "INSERT INTO contests (id, title, start_time, end_time, created_by) "
            "VALUES (1, 't', '2020-01-01T00:00:00+00:00', '2099-01-01T00:00:00+00:00', 1)"
        )
        db.execute("INSERT INTO contest_problems (contest_id, problem_id, label, points) VALUES (1, 1, 'A', 100)")

    def _submit(self, sid, verdict, score, user_id=2, contest_id=1, status="COMPLETED"):
        self.db.execute(
            """
            INSERT INTO submissions (id, user_id, problem_id, contest_id, language, source_storage_key,
                                     status, verdict, score, max_score, created_at)
            VALUES (%s, %s, 1, %s, 'cpp17', 'k', %s, %s, %s, 100, %s)
            """,
            (sid, user_id, contest_id, status, verdict, score, f"2026-01-01T00:{sid:02d}:00+00:00"),
        )

    def _linked(self):
        app_cache.clear()
        board = get_scoreboard(1, TEACHER, self.db)
        row = next(r for r in board["standings"] if r["user_id"] == 2)
        return row["problems"]["1"]["submission_id"]

    def test_links_the_scoring_submission(self):
        self._submit(1, "PENDING", 0, status="PENDING")
        self.assertIsNone(self._linked())
        self._submit(2, "CE", 0)
        self.assertEqual(self._linked(), 2)
        self._submit(3, "WA", 60)
        self._submit(4, "WA", 30)
        self._submit(5, "CE", 0)
        self.assertEqual(self._linked(), 3)
        self._submit(6, "AC", 100)
        self._submit(7, "AC", 100)
        self.assertEqual(self._linked(), 6)

    def test_lists_one_students_contest_attempts(self):
        self._submit(1, "WA", 10)
        self._submit(2, "AC", 100)
        self._submit(3, "AC", 100, user_id=3)
        self._submit(4, "AC", 100, contest_id=None)
        res = list_submissions(
            contest_id=1, user_id=2, problem_id=1, page_size=100, current_user=TEACHER, db=self.db
        )
        self.assertEqual([s["id"] for s in res["items"]], [2, 1])


if __name__ == "__main__":
    unittest.main()
