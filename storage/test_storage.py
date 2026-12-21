import importlib
import json
import os
import unittest
from unittest.mock import patch
from urllib.parse import parse_qs, urlsplit

import boto3
from moto import mock_aws

ADMIN = "admin@gmail.com"
ALICE = "alice@gmail.com"
BOB = "bob@gmail.com"


@mock_aws
class StorageTests(unittest.TestCase):
    def setUp(self):
        env = patch.dict(os.environ, AWS_DEFAULT_REGION="us-east-1", ADMIN=ADMIN,
                         BUCKET="example-private-storage", TABLE="storage", CLIENT_ID="test")
        env.start()
        self.addCleanup(env.stop)
        boto3.client("dynamodb").create_table(
            TableName="storage", BillingMode="PAY_PER_REQUEST",
            AttributeDefinitions=[dict(AttributeName=k, AttributeType="S") for k in ("pk", "id")],
            KeySchema=[dict(AttributeName="pk", KeyType="HASH"), dict(AttributeName="id", KeyType="RANGE")])
        self.api = importlib.reload(importlib.import_module("index"))
        s3 = self.api.s3
        s3.create_bucket(Bucket=self.api.BUCKET)
        s3.put_bucket_versioning(Bucket=self.api.BUCKET, VersioningConfiguration={"Status": "Enabled"})
        self.call(ADMIN, "access", email=ALICE, enabled=True)

    def call(self, user, action, status=200, claims=None, **body):
        identity = dict(iss="https://accounts.google.com", aud="test", sub=user,
                        email=user, email_verified="true")
        identity.update(claims or {})
        response = self.api.handler({"requestContext": {"authorizer": {"jwt": {"claims": identity}}},
                                     "body": json.dumps(dict(action=action, **body))}, None)
        self.assertEqual(response["statusCode"], status, response)
        return json.loads(response["body"])

    def upload(self, parent="", complete=True, name="a.jpg"):
        result = self.call(ALICE, "upload", name=name, size=3, parent=parent)
        url = urlsplit(result["url"])
        self.assertEqual(url.hostname, self.api.BUCKET + ".s3.us-east-1.amazonaws.com")
        self.assertEqual(parse_qs(url.query)["X-Amz-SignedHeaders"],
                         ["content-length;content-type;host;if-none-match"])
        key = "files/" + ALICE + "/" + result["id"]
        self.api.s3.put_object(Bucket=self.api.BUCKET, Key=key, Body=b"abc")
        if complete:
            self.call(ALICE, "complete", id=result["id"])
        return result["id"]

    def test_signed_reads_only_load_the_path(self):
        folder = self.call(ALICE, "folder", name="Photos")["id"]
        item = self.upload(folder)
        with patch.object(self.api, "records", side_effect=AssertionError("full catalog read")):
            self.call(ALICE, "preview", id=item)
            self.call(ADMIN, "download", owner=ALICE, id=item)
            self.call(ALICE, "preview", 404, id="rev")
        self.call(ALICE, "trash", id=folder)
        self.call(ALICE, "preview", 404, id=item)

    def test_copy_private_file_and_folder(self):
        folder = self.call(ALICE, "folder", name="photos")["id"]
        original = self.upload(folder)
        self.call(ADMIN, "copy", 403, id=original, owner=ALICE)
        target = self.call(ALICE, "copy", id=folder)["id"]
        copied = self.call(ALICE, "copy", id=original, parent=target)["id"]
        self.assertNotEqual(original, copied)
        self.call(ALICE, "trash", id=folder)
        self.call(ALICE, "copy", 404, id=original)
        self.call(ALICE, "download", id=copied)
        page = self.call(ALICE, "list")
        self.assertEqual(page["bytes"], 6)
        self.assertIn("photos (2)", [i["name"] for i in page["items"]])
        result = self.api.s3.get_object(Bucket=self.api.BUCKET, Key="files/" + ALICE + "/" + copied)
        self.assertEqual(result["Body"].read(), b"abc")

    def test_quota_includes_pending_and_trash(self):
        self.call(ALICE, "quota", 403, email=ALICE, quota=100)
        self.call(ADMIN, "quota", 400, email=ALICE, quota=-1)
        self.call(ADMIN, "quota", email=ALICE, quota=5)
        item = self.upload(complete=False)
        self.assertEqual(self.call(ALICE, "list")["reserved"], 3)
        self.call(ALICE, "upload", 409, name="b", size=3)
        self.call(ALICE, "complete", id=item)
        self.call(ALICE, "copy", 409, id=item)
        self.call(ALICE, "trash", id=item)
        self.call(ALICE, "upload", 409, name="b", size=3)
        self.call(ADMIN, "quota", email=ALICE, quota=0)
        self.upload()

    def test_audit_is_private_and_expires(self):
        item = self.upload()
        self.call(ADMIN, "list", owner=ALICE)
        self.call(ADMIN, "download", owner=ALICE, id=item)
        self.call(ALICE, "preview", id=item)
        self.call(ADMIN, "audit", 403, owner=ALICE)
        events = self.call(ALICE, "audit")["events"]
        self.assertEqual([e["action"] for e in events], ["preview", "download", "list"])
        self.assertEqual(events[1]["actor"], ADMIN)
        self.assertNotIn("a.jpg", json.dumps(events))
        self.assertNotIn("https://", json.dumps(events))
        for row in self.api.records("audit#" + ALICE):
            self.api.table.put_item(Item=dict(row, expires=1))
        self.assertFalse(self.call(ALICE, "audit")["events"])
        self.api.handler({"source":"aws.events"}, None)
        self.assertFalse(list(self.api.records("audit#" + ALICE)))

    def test_analytics_is_admin_only_and_fixed_to_one_distribution(self):
        with patch.dict(os.environ, WEBSITE_DISTRIBUTION=""):
            self.call(ADMIN, "analytics", 404)
            self.assertNotIn("analytics", self.call(ADMIN, "list"))
        with patch.dict(os.environ, WEBSITE_DISTRIBUTION="SITETEST123"):
            self.assertTrue(self.call(ADMIN, "list")["analytics"])
            self.assertNotIn("analytics", self.call(ALICE, "list"))
            with patch.object(self.api.boto3, "client") as client:
                self.call(ALICE, "analytics", 403, owner=ADMIN)
                client.assert_not_called()
                def metrics(**kwargs):
                    self.assertEqual(kwargs["Dimensions"][0]["Value"], "SITETEST123")
                    self.assertEqual(kwargs["Namespace"], "AWS/CloudFront")
                    return {"Datapoints":[{"Timestamp":kwargs["StartTime"], "Sum":12}]}
                client.return_value.get_metric_statistics.side_effect = metrics
                rows = self.call(ADMIN, "analytics", distribution="OTHER")["days"]
                self.assertEqual(len(rows), 14)
                self.assertEqual(rows[0]["requests"], 12)
                self.assertEqual(rows[0]["downloaded"], 12)
                self.assertIsNone(rows[-1]["requests"])

    def test_resume_multipart(self):
        import hashlib
        data = [b"x" * self.api.CHUNK, b"end"]
        size = sum(map(len, data))
        args = dict(name="movie", size=size, deduplicate=True,
                    digest=hashlib.md5(b"".join(data)).hexdigest(),
                    parts=[hashlib.md5(x).hexdigest() for x in data])
        result = self.call(ALICE, "upload", **args)
        item = result["id"]
        self.assertEqual(result["done"], [])
        self.call(ADMIN, "parts", 403, id=item, owner=ALICE, numbers=[1])
        self.call(ALICE, "parts", 400, id=item, numbers=[3])
        drive = self.api.Drive(ALICE)
        kwargs = drive.multipart_args(drive.nodes[item])
        for number, part in enumerate(data, 1):
            urls = self.call(ALICE, "parts", id=item, numbers=[number])["urls"]
            self.assertIn("content-md5", urls[0]["url"])
            self.api.s3.upload_part(**kwargs, PartNumber=number, Body=part, ContentMD5=urls[0]["checksum"])
            if number == 1:
                self.call(ALICE, "complete", 409, id=item)
                resumed = self.call(ALICE, "upload", **args)
                self.assertEqual((resumed["id"], resumed["done"]), (item, [1]))
        self.call(ALICE, "complete", id=item)
        self.assertEqual(self.call(ALICE, "list")["bytes"], size)
        self.assertTrue(self.call(ALICE, "upload", **args)["skipped"])
        self.assertNotIn("uploadId", self.api.Drive(ALICE).nodes[item])

    def test_duplicate_scope(self):
        a = self.upload(name="one")
        b = self.upload(name="two")
        self.assertEqual(set(self.call(ALICE, "duplicates")["groups"][0]), {a,b})
        self.call(ADMIN, "duplicates", 403, owner=ALICE)
        self.call(ALICE, "trash", id=a)
        self.assertEqual(self.call(ALICE, "duplicates")["groups"], [])

    def test_allowlist(self):
        self.call(BOB, "list", 403)
        self.call(ALICE, "list", 401, claims={"email_verified": "false"})
        self.call(ADMIN, "users", 401, claims={"aud": "wrong"})
        self.call(ALICE, "users", 403)
        self.call(ALICE, "access", 403, email=BOB, enabled=True)
        self.call(ADMIN, "access", 400, email=ADMIN, enabled=False)
        self.call(ALICE, "list", 403, claims={"sub": "changed"})
        self.call(ADMIN, "access", email=ALICE, enabled=False)
        self.call(ALICE, "list", 403)

    def test_isolation(self):
        item = self.upload()
        self.call(ADMIN, "access", email=BOB, enabled=True)
        self.call(BOB, "list", 403, owner=ALICE)
        self.call(BOB, "download", 404, id=item)
        self.call(BOB, "trash", 403, id=item, owner=ALICE)
        self.call(ADMIN, "trash", 403, id=item, owner=ALICE)
        self.assertEqual(self.call(ADMIN, "list", owner=ALICE)["bytes"], 3)
        self.assertEqual(self.call(ADMIN, "preview", owner=ALICE, id=item)["mime"], "image/jpeg")
        self.assertIn("versionId", self.call(ALICE, "download", id=item)["url"])

    def test_tree(self):
        first = self.call(ALICE, "folder", name="parent")["id"]
        sub = self.call(ALICE, "folder", name="sub", parent=first)["id"]
        item = self.upload(sub)
        self.call(ALICE, "move", 400, id=first, parent=sub)
        self.call(ALICE, "trash", id=first)
        self.call(ALICE, "download", 404, id=item)
        self.call(ALICE, "move", 404, id=sub)
        self.assertEqual(len(self.call(ALICE, "list")["items"]), 1)
        self.call(ALICE, "restore", id=first)
        self.call(ALICE, "move", id=item, parent=first)
        self.call(ALICE, "rename", id=item, name="test.html")
        self.call(ALICE, "preview", 400, id=item)
        self.assertEqual(len(self.call(ALICE, "list")["items"]), 3)

    def test_expiry(self):
        folder = self.call(ALICE, "folder", name="folder")["id"]
        self.upload(folder)
        self.upload(complete=False)
        self.call(ALICE, "trash", id=folder)
        drive = self.api.Drive(ALICE)
        drive.now += self.api.DAY * 2
        drive.purge()
        self.assertEqual(len(self.api.Drive(ALICE).nodes), 2)
        drive = self.api.Drive(ALICE)
        drive.now += self.api.DAY * 30
        drive.purge()
        self.assertEqual(self.api.Drive(ALICE).nodes, {})
        self.assertNotIn("Versions", self.api.s3.list_object_versions(Bucket=self.api.BUCKET))

    def test_limits(self):
        for size in (-1, 5_000_000_001, 1.5, True):
            self.call(ALICE, "upload", 400, size=size, name="test")
        self.call(ALICE, "upload", size=5_000_000_000, name="test")
        self.call(ALICE, "folder", 400, name="../test")
        self.assertEqual(self.call(ALICE, "list")["items"], [])

    def test_stale_cleanup_cannot_delete_a_restored_version(self):
        from botocore.exceptions import ClientError
        item = self.upload()
        self.call(ALICE, "trash", id=item)
        stale = self.api.Drive(ALICE)
        stale.now += self.api.DAY * 31
        self.call(ALICE, "restore", id=item)
        with self.assertRaises(ClientError):
            stale.purge()
        self.assertEqual(self.api.s3.head_object(Bucket=self.api.BUCKET,
                         Key="files/" + ALICE + "/" + item)["ContentLength"], 3)

    def test_size_mismatch_and_revoked_upload(self):
        item = self.call(ALICE, "upload", name="short.txt", size=5)["id"]
        self.api.s3.put_object(Bucket=self.api.BUCKET, Key="files/" + ALICE + "/" + item, Body=b"a")
        self.call(ALICE, "complete", 409, id=item)
        self.assertEqual(self.call(ALICE, "list")["items"], [])
        self.call(ADMIN, "access", email=ALICE, enabled=False)
        self.call(ALICE, "complete", 403, id=item)
        self.call(ALICE, "upload", 403, name="file", size=2)

    def test_duplicate_and_conflict(self):
        import hashlib
        def start(data, parent=""):
            return self.call(ALICE, "upload", parent=parent, name="a.jpg", size=len(data),
                             deduplicate=True, digest=hashlib.md5(data).hexdigest())

        def finish(upload, data):
            self.api.s3.put_object(Bucket=self.api.BUCKET, Key="files/" + ALICE + "/" + upload["id"], Body=data)
            return self.call(ALICE, "complete", id=upload["id"])

        a, b = start(b"abc"), start(b"abc")
        self.assertEqual(finish(a, b"abc")["name"], "a.jpg")
        self.assertTrue(finish(b, b"abc")["skipped"])
        self.assertTrue(self.call(ALICE, "upload", deduplicate=True, name="a.jpg", size=3)["compare"])
        self.assertTrue(start(b"abc")["skipped"])
        self.assertEqual(finish(start(b"xyz"), b"xyz")["name"], "a (2).jpg")
        self.assertTrue(start(b"xyz")["skipped"])
        self.assertEqual(self.call(ALICE, "list")["bytes"], 6)
        folder = self.call(ALICE, "folder", name="photos", reuse=True)["id"]
        self.assertEqual(folder, self.call(ALICE, "folder", name="photos", reuse=True)["id"])
        self.assertEqual(finish(start(b"abc", folder), b"abc")["name"], "a.jpg")

    def test_legacy_same_name(self):
        item = self.upload()
        self.api.table.update_item(Key={"pk":"drive#" + ALICE, "id":item}, UpdateExpression="REMOVE etag")
        result = self.call(ALICE, "upload", name="a.jpg", size=3, deduplicate=True,
                           digest="900150983cd24fb0d6963f7d28e17f72")
        self.assertTrue(result["skipped"])

    def test_delete_only_confirmed_own_trash(self):
        folder = self.call(ALICE, "folder", name="folder")["id"]
        sub = self.call(ALICE, "folder", name="child", parent=folder)["id"]
        self.upload(sub)
        other = self.upload()
        self.call(ALICE, "delete", 409, id=folder, confirm=True)
        self.call(ALICE, "trash", id=folder)
        self.call(ALICE, "delete", 409, id=folder)
        self.call(ALICE, "delete", 409, id=folder, confirm=True, expires=1)
        self.call(ALICE, "delete", 409, id=sub, confirm=True)
        expiry = self.api.Drive(ALICE).nodes[folder]["expires"]
        self.call(ADMIN, "delete", 403, owner=ALICE, id=folder, confirm=True, expires=int(expiry))
        before = self.call(ALICE, "list")
        self.assertEqual((before["bytes"], before["binBytes"]), (6, 3))
        with patch.object(self.api, "queue_delete") as submit:
            self.call(ALICE, "delete", id=folder, confirm=True, expires=int(expiry))
            submit.assert_called_once_with(ALICE, folder)
        during = self.call(ALICE, "list")
        self.assertEqual((during["bytes"], during["binBytes"]), (3, 0))
        self.assertEqual((during["cleanupBytes"], during["cleanupItems"]), (3, 3))
        self.call(ALICE, "restore", 409, id=folder)
        event = dict(source="drive.delete", owner=ALICE, id=folder)
        self.api.handler(dict(event, id=other), None)
        with patch.object(self.api.s3, "delete_objects", return_value={"Errors": [{"Code": "Denied"}]}):
            with self.assertRaises(RuntimeError):
                self.api.handler(event, None)
        self.assertEqual(self.call(ALICE, "list")["cleanupItems"], 3)
        self.api.handler(event, None)
        self.api.handler(event, None)
        self.assertEqual(self.call(ALICE, "list")["cleanupItems"], 0)
        self.call(ALICE, "restore", 404, id=folder)
        self.assertEqual(list(self.api.Drive(ALICE).nodes), [other])
        self.assertEqual(len(self.api.s3.list_object_versions(Bucket=self.api.BUCKET)["Versions"]), 1)

    def test_async_dispatch_and_scheduled_recovery(self):
        item = self.upload()
        self.call(ALICE, "trash", id=item)
        expiry = self.call(ALICE, "list")["items"][0]["expires"]
        with patch.dict(os.environ, AWS_LAMBDA_FUNCTION_NAME="drive"), patch.object(boto3, "client") as client:
            invoke = client.return_value.invoke
            invoke.side_effect = self.api.BotoCoreError()
            self.call(ALICE, "delete", id=item, confirm=True, expires=expiry)
            self.assertEqual(invoke.call_args.kwargs["InvocationType"], "Event")
            self.assertEqual(json.loads(invoke.call_args.kwargs["Payload"]),
                             dict(source="drive.delete", owner=ALICE, id=item))
        report = self.call(ALICE, "list")
        self.assertEqual((report["items"], report["bytes"], report["cleanupBytes"]), ([], 0, 3))
        self.api.handler({"source": "aws.events"}, None)
        self.assertEqual(self.call(ALICE, "list")["cleanupBytes"], 0)

    def test_large_delete_resumes_after_interrupted_batch(self):
        folder = self.call(ALICE, "folder", name="tree")["id"]
        with self.api.table.batch_writer() as writer:
            for i in range(100):
                writer.put_item(Item=dict(pk="drive#" + ALICE, id=str(i), kind="folder", parent=folder))
        self.call(ALICE, "trash", id=folder)
        expiry = self.call(ALICE, "list")["items"][0]["expires"]
        with patch.object(self.api, "queue_delete"):
            self.call(ALICE, "delete", id=folder, confirm=True, expires=expiry)
        event = dict(source="drive.delete", owner=ALICE, id=folder)
        write = self.api.db.transact_write_items
        def interrupt(TransactItems):
            if len(TransactItems) < 90:
                raise RuntimeError()
            return write(TransactItems=TransactItems)
        with patch.object(self.api.db, "transact_write_items", side_effect=interrupt):
            with self.assertRaises(RuntimeError):
                self.api.handler(event, None)
        self.assertEqual(self.call(ALICE, "list")["cleanupItems"], 11)
        self.api.handler(event, None)
        self.assertEqual(self.api.Drive(ALICE).nodes, {})

    def test_report_permissions_and_expiration(self):
        report = dict(batch="1800000000000-"+"a"*36, part=0, rows=[
            {"path":"folder/test", "status":"failed", "detail":"Upload interrupted"}])
        self.call(ALICE, "report", **report)
        self.call(ALICE, "report", **report)
        self.call(ADMIN, "history", 403, owner=ALICE)
        self.assertEqual(self.call(ADMIN, "history")["parts"], [])
        self.assertEqual(self.call(ALICE, "history")["parts"], [dict(batch=report["batch"],rows=report["rows"])])
        self.assertEqual(self.call(ALICE, "list")["items"], [])
        with patch("index.time.time", return_value=2300000000):
            self.assertEqual(self.call(ALICE, "history")["parts"], [])

    def test_stars_and_cancelled_destination(self):
        parent = self.call(ALICE, "folder", name="Photos")["id"]
        self.call(ALICE, "star", id=parent, starred=True)
        self.assertTrue(self.call(ALICE, "list")["items"][0]["starred"])
        self.call(ADMIN, "star", 403, owner=ALICE, id=parent, starred=False)
        pending = self.upload(parent, complete=False)
        self.call(ALICE, "trash", id=parent)
        self.call(ALICE, "complete", 400, id=pending)
        self.assertEqual(self.call(ALICE, "list")["bytes"], 0)
