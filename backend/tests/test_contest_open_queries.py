"""Opening a contest must stay cheap: every query is a round trip to a remote database."""
import os
import tempfile
import unittest

from fastapi import HTTPException

from backend.app.api.v1.contests import get_contest
from backend.app.core.database import Database

STUDENT_IN_CLASS = {"id": 2, "roles": ["student"]}
STUDENT_OUTSIDE = {"id": 3, "roles": ["student"]}


class TestContestOpenQueries(unittest.TestCase):
    def setUp(self):
        self.tmpdir = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmpdir.cleanup)
        db = self.db = Database(f"sqlite:///{os.path.join(self.tmpdir.name, 'test.db')}")
        db.init_schema()
        for uid, name in ((1, "teacher"), (2, "inside"), (3, "outside")):
            db.execute(
                "INSERT INTO users (id, username, email, password_hash) VALUES (%s, %s, %s, 'x')",
                (uid, name, f"{name}@example.com"),
            )
        db.execute("INSERT INTO classrooms (id, name, join_code, teacher_id) VALUES (1, 'c', 'J', 1)")
        db.execute("INSERT INTO classroom_students (classroom_id, student_id) VALUES (1, 2)")
        db.execute("INSERT INTO problems (id, code, title) VALUES (1, 'A', 'A')")
        db.execute(
            """
            INSERT INTO contests (id, title, start_time, end_time, visibility, password, created_by)
            VALUES (1, 't', '2020-01-01T00:00:00+00:00', '2099-01-01T00:00:00+00:00', 'public', 'pw', 1)
            """
        )
        db.execute("INSERT INTO contest_problems (contest_id, problem_id, label, points) VALUES (1, 1, 'A', 100)")
        db.execute("INSERT INTO contest_classrooms (contest_id, classroom_id) VALUES (1, 1)")

    def test_classroom_and_password_contest_opens_in_two_queries(self):
        locked = get_contest(1, STUDENT_IN_CLASS, self.db)
        self.assertTrue(locked["requires_password"])
        self.assertEqual(locked["problems"], [])
        self.assertNotIn("password", locked)

        self.db.execute("INSERT INTO contest_access (contest_id, user_id) VALUES (1, 2)")
        queries = []
        for name in ("fetchone", "fetchall"):
            original = getattr(self.db, name)

            def counted(sql, params=(), _original=original):
                queries.append(sql)
                return _original(sql, params)

            setattr(self.db, name, counted)
        opened = get_contest(1, STUDENT_IN_CLASS, self.db)
        self.assertEqual([p["code"] for p in opened["problems"]], ["A"])
        self.assertLessEqual(len(queries), 2)

    def test_outsiders_are_refused(self):
        for user, code in ((STUDENT_OUTSIDE, 403), (None, 401)):
            with self.assertRaises(HTTPException) as ctx:
                get_contest(1, user, self.db)
            self.assertEqual(ctx.exception.status_code, code)


if __name__ == "__main__":
    unittest.main()
