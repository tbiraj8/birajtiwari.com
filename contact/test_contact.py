import json
import os
import unittest
from unittest.mock import Mock, patch

os.environ.update(AWS_DEFAULT_REGION="us-east-1", AWS_EC2_METADATA_DISABLED="true")
import index as api


class ContactTests(unittest.TestCase):
    def setUp(self):
        api.attempts.clear()
        self.table = Mock()
        for name, value in (("table", self.table), ("SECRET", "mock")):
            change = patch.object(api, name, value)
            change.start()
            self.addCleanup(change.stop)
        self.fields = dict(name="Jane", email="jane@example.com", message="Could we talk?", turnstile="private-token")
        mock_http = patch.object(api, "urlopen")
        self.http = mock_http.start()
        self.addCleanup(mock_http.stop)
        self.http.return_value.__enter__.return_value.read.return_value = json.dumps(
            dict(success=True, hostname=api.HOST, action="contact"))
        self.event = dict(httpMethod="POST", requestContext=dict(extendedRequestId="extended",
                          identity=dict(sourceIp="192.0.2.1", userAgent="browser")),
                          headers={"Origin": api.ORIGIN, "Content-Type": "application/json",
                                   "X-Forwarded-For": "203.0.113.12"})

    def submit(self, **fields):
        body = json.dumps({**self.fields, **fields})
        with self.assertLogs(level="INFO") as logs:
            result = api.handler(dict(self.event, body=body), Mock(aws_request_id="reference"))
        self.audit = audit = logs.records[-1].contact
        self.assertEqual(audit["sourceIp"], "192.0.2.1")
        self.assertEqual(audit["trace"], json.loads(result["body"])["reference"])
        for value in ["jane@example.com", "Could we talk?", "private-token"]:
            self.assertNotIn(value, str(audit) + result["body"])
        return result["statusCode"]

    def test_secret_required(self):
        with patch.object(api, "SECRET", ""):
            self.assertEqual(self.submit(), 503)
        self.table.put_item.assert_not_called()

    def test_accept(self):
        self.assertEqual(self.submit(), 200)
        self.assertEqual(self.audit["siteverify"], "validated")
        req = self.http.call_args.args[0]
        self.assertEqual(req.full_url, "https://challenges.cloudflare.com/turnstile/v0/siteverify")
        self.assertEqual(json.loads(req.data)["response"], "private-token")
        self.assertEqual(self.table.put_item.call_args.kwargs["Item"]["reference"], "reference")

    def test_invalid(self):
        for fields in [dict(message="1234567890"), dict(name=[]), dict(email="invalid"),
                       dict(message=" "), dict(website="spam")]:
            self.assertEqual(self.submit(**fields), 400)
        self.table.put_item.assert_not_called()

    def test_throttle(self):
        for _ in range(5):
            self.assertEqual(self.submit(message="0"), 400)
        self.assertEqual(self.submit(), 429)
        self.table.put_item.assert_not_called()
        with patch.object(api.time, "monotonic", return_value=api.time.monotonic()+61):
            self.assertEqual(self.submit(), 200)

    def test_origin(self):
        self.event["headers"]["Origin"] = "https://example.com"
        self.assertEqual(self.submit(), 403)
        self.table.put_item.assert_not_called()

    @patch.object(api, "urlopen")
    def test_challenge(self, request):
        with patch.object(api, "SECRET", "mock"):
            self.assertEqual(self.submit(turnstile=""), 403)
            for host, action, success, status in [(api.HOST, "contact", False, 403),
                                                ("other", "contact", True, 403),
                                                (api.HOST, "other", True, 403),
                                                (api.HOST, "contact", True, 200)]:
                request.return_value.__enter__.return_value.read.return_value = json.dumps(
                    dict(hostname=host, action=action, success=success))
                self.assertEqual(self.submit(turnstile="private-token"), status)
            self.table.put_item.assert_called_once()

    def test_errors(self):
        with patch.object(api, "SECRET", "mock"), patch.object(api, "urlopen", side_effect=TimeoutError):
            self.assertEqual(self.submit(turnstile="private-token"), 503)
        self.table.put_item.assert_not_called()
        self.table.put_item.side_effect = RuntimeError()
        self.assertEqual(self.submit(), 503)
