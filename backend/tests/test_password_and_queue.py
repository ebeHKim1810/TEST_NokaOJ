"""Self-service password change, session invalidation and the judge queue position."""
import os
import tempfile
import threading
import time
import unittest
from unittest import mock

from fastapi.testclient import TestClient

SUBMISSION = "backend.app.services.submission_service.process_submission_job"


class TestPasswordAndQueue(unittest.TestCase):
    def setUp(self):
        self.tmpdir = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmpdir.cleanup)
        env = mock.patch.dict(
            os.environ,
            {
                "APP_ENV": "test",
                "DATABASE_URL": f"sqlite:///{os.path.join(self.tmpdir.name, 'test.db')}",
                "STORAGE_BACKEND": "local",
                "STORAGE_LOCAL_PATH": self.tmpdir.name,
            },
        )
        env.start()
        self.addCleanup(env.stop)
        from backend.app.core.cache import app_cache
        from backend.app.core.config import get_settings
        from backend.app.core.database import reset_db_instance
        from backend.app.core.storage import reset_storage_instance

        get_settings.cache_clear()
        self.addCleanup(get_settings.cache_clear)
        app_cache.clear()
        self.db = reset_db_instance(os.environ["DATABASE_URL"])
        self.db.init_schema()
        reset_storage_instance(self.tmpdir.name)
        from backend.app.main import create_app

        self.client = TestClient(create_app())
        self.old = self._register("student1", "old-password")

    def _register(self, name, password):
        r = self.client.post(
            "/api/v1/auth/register",
            json={"username": name, "email": f"{name}@example.com", "password": password},
        )
        self.assertEqual(r.status_code, 201, r.text)
        return r.json()["access_token"]

    def _me(self, token):
        return self.client.get("/api/v1/auth/me", headers={"Authorization": f"Bearer {token}"})

    def _change(self, token, current, new):
        return self.client.post(
            "/api/v1/auth/change-password",
            headers={"Authorization": f"Bearer {token}"},
            json={"current_password": current, "new_password": new},
        )

    def _login(self, password):
        body = {"username": "student1", "password": password}
        return self.client.post("/api/v1/auth/login", json=body)

    def test_change_password_ends_other_sessions_only(self):
        other = self._register("student2", "other-password")
        self.assertNotIn("password_version", self._me(self.old).json())
        r = self._change(self.old, "old-password", "new-password")
        self.assertEqual(r.status_code, 200, r.text)
        self.assertEqual(self._me(self.old).status_code, 401)
        self.assertEqual(self._me(r.json()["access_token"]).status_code, 200)
        self.assertEqual(self._me(other).status_code, 200)
        self.assertEqual(self._login("old-password").status_code, 401)
        self.assertEqual(self._login("new-password").status_code, 200)

    def test_tokens_issued_before_this_version_still_work(self):
        from backend.app.core.security import create_access_token

        user = self._me(self.old).json()
        legacy = create_access_token({"sub": str(user["id"]), "username": "student1", "roles": []})
        self.assertEqual(self._me(legacy).status_code, 200)

    def test_bad_requests_and_guessing_are_refused(self):
        self.assertEqual(self._change("bad-token", "old-password", "new-password").status_code, 401)
        self.assertEqual(self._change(self.old, "old-password", "short").status_code, 422)
        self.assertEqual(self._change(self.old, "old-password", "old-password").status_code, 400)
        self.assertEqual(self._change(self.old, "old-password", " " * 8).status_code, 400)
        for _ in range(5):
            self.assertEqual(self._change(self.old, "wrong", "new-password").status_code, 400)
        self.assertEqual(self._change(self.old, "old-password", "new-password").status_code, 429)
        self.assertEqual(self._login("old-password").status_code, 200)

    def test_queue_position_counts_down(self):
        from backend.app.core import queue

        release = {i: threading.Event() for i in (1, 2, 3)}
        self.addCleanup(lambda: [e.set() for e in release.values()])

        def judge(submission_id, db, storage):
            release[submission_id].wait(10)
            if submission_id == 2:
                raise RuntimeError("judge failed")

        def ahead(i):
            headers = {"Authorization": f"Bearer {self.old}"}
            r = self.client.get(f"/api/v1/submissions/{i}/queue", headers=headers)
            self.assertEqual(r.status_code, 200, r.text)
            return r.json()["ahead"]

        def wait_until(i, expected):
            deadline = time.monotonic() + 5
            while ahead(i) != expected and time.monotonic() < deadline:
                time.sleep(0.02)
            self.assertEqual(ahead(i), expected)

        settings = mock.Mock(judge_dispatch_mode="thread", redis_url="", app_env="production",
                             judge_max_concurrent_threads=1)
        queue.reset_judge_semaphore()
        self.addCleanup(queue.reset_judge_semaphore)
        with mock.patch.object(queue, "get_settings", return_value=settings), mock.patch(
            SUBMISSION, side_effect=judge
        ):
            for i in (1, 2, 3):
                queue.enqueue_submission_job(i, self.db, None)
            self.assertEqual([ahead(1), ahead(2), ahead(3)], [0, 1, 2])
            release[1].set()
            wait_until(1, None)
            wait_until(3, 1)
            release[2].set()  # a job that fails must leave the queue too
            wait_until(3, 0)
            release[3].set()
            wait_until(3, None)
        self.assertEqual(self.client.get("/api/v1/submissions/1/queue").status_code, 401)


if __name__ == "__main__":
    unittest.main()
