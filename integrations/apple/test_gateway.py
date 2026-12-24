import unittest
from unittest.mock import patch
import gateway


class GatewayModes(unittest.TestCase):
    def test_diagnostic_preserved(self):
        with patch.object(gateway, "MODE", "diagnostic"), patch.object(gateway, "compile_query", return_value="diagnostic") as compile_query, patch("adapter.execute") as execute:
            self.assertEqual(gateway.answer_query("query"), "diagnostic")
            compile_query.assert_called_once_with("query")
            execute.assert_not_called()

    def test_inference_unverified(self):
        result = {"status": "EXECUTED_UNVERIFIED", "package_integrity_verified": True,
                  "results": {"task-1": {"response": "candidate answer"}}}
        with patch.object(gateway, "MODE", "inference"), patch("adapter.execute", return_value=result):
            answer = gateway.answer_query("query")
            self.assertIn("EXECUTED_UNVERIFIED", answer)
            self.assertIn("candidate answer", answer)

    def test_invalid_status_rejected(self):
        with patch.object(gateway, "MODE", "inference"), patch("adapter.execute", return_value={"status": "VERIFIED"}):
            with self.assertRaises(RuntimeError):
                gateway.answer_query("query")


if __name__ == "__main__":
    unittest.main()
