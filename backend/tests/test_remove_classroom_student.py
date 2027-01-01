"""Removing a student from a classroom drops the membership and nothing else."""
import os
import tempfile
import unittest
from unittest.mock import MagicMock

from fastapi import HTTPException

from backend.app.api.v1.classrooms import remove_student
from backend.app.core.database import Database

OWNER = {"id": 1, "roles": ["teacher"]}
OTHER_TEACHER = {"id": 2, "roles": ["teacher"]}
ADMIN = {"id": 3, "roles": ["admin"]}


class TestRemoveClassroomStudent(unittest.TestCase):
    def setUp(self):
        self.tmpdir = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmpdir.cleanup)
        db = self.db = Database(f"sqlite:///{os.path.join(self.tmpdir.name, 'test.db')}")
        db.init_schema()
        for uid in range(1, 6):
            db.execute(
                "INSERT INTO users (id, username, email, password_hash) VALUES (%s, %s, %s, 'x')",
                (uid, f"u{uid}", f"u{uid}@example.com"),
            )
        for cid in (1, 2):
            db.execute(
                "INSERT INTO classrooms (id, name, join_code, teacher_id) VALUES (%s, 'c', %s, 1)", (cid, f"J{cid}")
            )
            db.execute("INSERT INTO classroom_students (classroom_id, student_id) VALUES (%s, 4)", (cid,))
        db.execute("INSERT INTO classroom_students (classroom_id, student_id) VALUES (1, 5)")
        self.request = MagicMock(headers={}, client=MagicMock(host="127.0.0.1"))

    def _remove(self, user, classroom_id=1, student_id=4):
        return remove_student(classroom_id, student_id, self.request, user, self.db)

    def _members(self):
        rows = self.db.fetchall("SELECT classroom_id, student_id FROM classroom_students")
        return {(r["classroom_id"], r["student_id"]) for r in rows}

    def test_only_the_chosen_membership_is_removed(self):
        self.assertTrue(self._remove(OWNER)["removed"])
        self.assertEqual(self._members(), {(1, 5), (2, 4)})
        self.assertIsNotNone(self.db.fetchone("SELECT id FROM users WHERE id = 4 AND deleted_at IS NULL"))
        self._remove(ADMIN, student_id=5)
        self.assertEqual(self._members(), {(2, 4)})

    def test_refusals_change_nothing(self):
        before = self._members()
        for user, kwargs, code in (
            (OTHER_TEACHER, {}, 403),
            (OWNER, {"student_id": 3}, 404),
            (OWNER, {"classroom_id": 99}, 404),
        ):
            with self.assertRaises(HTTPException) as ctx:
                self._remove(user, **kwargs)
            self.assertEqual(ctx.exception.status_code, code)
        self.assertEqual(self._members(), before)


if __name__ == "__main__":
    unittest.main()
