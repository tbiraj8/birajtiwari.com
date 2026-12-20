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
