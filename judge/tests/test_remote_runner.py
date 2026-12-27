"""The socket bridge must return the same objects as calling the judge in-process."""
import socket
import threading
import unittest
from unittest.mock import patch

from judge import remote, runner_service
from judge.worker.worker import JudgeEngine, SubmissionJudgeResult, TestcaseInput, TestcaseJudgeResult


class TestRemoteRunner(unittest.TestCase):
    def _call(self, impl, **kwargs):
        client, server = socket.socketpair()

        def serve():
            with server:
                remote.send_message(server, runner_service.execute(remote.recv_message(server)))

        t = threading.Thread(target=serve)
        # Server side runs `impl`; the client side goes through the public JudgeEngine method.
        with patch.object(runner_service, "JudgeEngine", return_value=impl), \
                patch.object(remote, "_connect", return_value=client), \
                patch.dict("os.environ", {"JUDGE_RUNNER_SOCKET": "x"}):
            t.start()
            try:
                return JudgeEngine().judge_submission(**kwargs)
            finally:
                t.join(10)

    def test_round_trip(self):
        seen = {}

        class Impl:
            def judge_submission(self, **kw):
                seen.update(kw)
                return SubmissionJudgeResult("AC", 100, 100, 5, 6, "", [TestcaseJudgeResult(7, "AC", 5, 6, 1, "ổn")])

        tc = TestcaseInput(7, "t", "1 2", "3")
        res = self._call(Impl(), source_code="việt", language_id="cpp17", testcases=[tc])
        self.assertEqual(seen["testcases"], [tc])
        self.assertEqual(seen["source_code"], "việt")
        self.assertEqual(res.results[0], TestcaseJudgeResult(7, "AC", 5, 6, 1, "ổn"))

    def test_runner_error_is_raised(self):
        class Impl:
            def judge_submission(self, **kw):
                raise ValueError("boom")

        with self.assertRaisesRegex(RuntimeError, "boom"):
            self._call(Impl(), source_code="", language_id="cpp17", testcases=[])


if __name__ == "__main__":
    unittest.main()
