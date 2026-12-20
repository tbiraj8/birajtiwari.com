"""Private drive HTTP API and scheduled recycle bin cleanup."""
import json
import os
import re
import time
import uuid
from urllib.parse import quote

import boto3
from boto3.dynamodb.types import TypeSerializer
from botocore.config import Config
from botocore.exceptions import ClientError

ADMIN = os.environ["ADMIN"].lower()
BUCKET = os.environ["BUCKET"]
TABLE = os.environ["TABLE"]
DAY = 86400
LIMIT = 5_000_000_000
USERS = "users"
table = boto3.resource("dynamodb").Table(TABLE)
db = boto3.client("dynamodb")
s3 = boto3.client("s3", config=Config(
    signature_version="s3v4", request_checksum_calculation="when_required",
    s3={"us_east_1_regional_endpoint": "regional", "addressing_style": "virtual"}))
PREVIEW = {
    "jpg": "image/jpeg", "jpeg": "image/jpeg", "png": "image/png",
    "webp": "image/webp", "gif": "image/gif", "pdf": "application/pdf",
    "mp4": "video/mp4", "webm": "video/webm", "mov": "video/quicktime",
    "mp3": "audio/mpeg", "wav": "audio/wav", "m4a": "audio/mp4",
    "txt": "text/plain", "csv": "text/plain", "md": "text/plain",
}


class Problem(Exception):
    def __init__(self, status, message):
        self.status, self.message = status, message


def require(ok, message="Invalid request.", status=400):
    if not ok:
        raise Problem(status, message)


def gmail(value):
    require(isinstance(value, str))
    email = value.strip().lower()
    require(re.fullmatch(r"[a-z0-9.]{1,64}@gmail\.com", email), "Enter a Gmail address.")
    return email


def records(pk):
    args = dict(KeyConditionExpression="pk = :p", ExpressionAttributeValues={":p": pk},
                ConsistentRead=True)
    while True:
        page = table.query(**args)
        yield from page["Items"]
        if "LastEvaluatedKey" not in page:
            return
        args["ExclusiveStartKey"] = page["LastEvaluatedKey"]


def get(pk, item):
    return table.get_item(Key={"pk": pk, "id": item}, ConsistentRead=True).get("Item")


def authorize(claims):
    require(claims.get("email_verified") in ("true", "True", True) and claims.get("sub")
            and claims.get("iss") == "https://accounts.google.com"
            and claims.get("aud") == os.environ["CLIENT_ID"], "Google sign-in required.", 401)
    email = gmail(claims.get("email"))
    if email == ADMIN:
        return email
    user = get(USERS, email)
    require(user and user["enabled"] and user.get("subject", claims["sub"]) == claims["sub"],
            "This account does not have access. Ask Biraj to approve your Gmail address.", 403)
    if "subject" not in user:
        table.update_item(Key={"pk": USERS, "id": email},
                          UpdateExpression="SET subject = :s",
                          ConditionExpression="enabled = :yes AND attribute_not_exists(subject)",
                          ExpressionAttributeValues={":s": claims["sub"], ":yes": True})
    return email


def encode(values):
    return {k: TypeSerializer().serialize(v) for k, v in values.items()}


class Drive:
    """Read a user's tree consistently and serialize edits across tabs using a revision."""
    def __init__(self, owner):
        self.owner = owner
        self.pk = "drive#" + owner
        self.rev = self.revision()
        self.nodes = {r["id"]: r for r in records(self.pk) if r["id"] != "rev"}
        require(self.revision() == self.rev, "Drive changed. Refresh and retry.", 409)
        self.now = int(time.time())

    def revision(self):
        return (get(self.pk, "rev") or {}).get("value", 0)

    def save(self, node, remove=False):
        edit = ({"Delete": {"TableName": TABLE, "Key": encode({"pk": self.pk, "id": node["id"]})}}
                if remove else {"Put": {"TableName": TABLE, "Item": encode(node)}})
        db.transact_write_items(TransactItems=[edit, {"Update": {
            "TableName": TABLE, "Key": encode({"pk": self.pk, "id": "rev"}),
            "UpdateExpression": "SET #v = :next",
            "ConditionExpression": "attribute_not_exists(#v) OR #v = :rev",
            "ExpressionAttributeNames": {"#v": "value"},
            "ExpressionAttributeValues": encode({":next": self.rev + 1, ":rev": self.rev}),
        }}])
        self.rev += 1

    def ancestors(self, item):
        chain = []
        while item:
            node = self.nodes.get(item)
            require(node and item not in chain, "Item unavailable.", 404)
            chain.append(item)
            item = node["parent"]
        return chain

    def visible(self, item):
        return all(not self.nodes[i].get("expires") for i in self.ancestors(item))

    def destination(self, parent, item=None):
        require(isinstance(parent, str) and self.visible(parent) and
                (not parent or self.nodes[parent]["kind"] == "folder") and
                item not in self.ancestors(parent), "Choose a valid destination.")

    def key(self, node):
        return "files/" + self.owner + "/" + node["id"]

    def listing(self, body):
        visible = [n for n in self.nodes.values() if self.visible(n["id"]) or
                   (n["kind"] != "pending" and not n.get("purging") and n.get("expires", 0) > self.now)]
        visible.sort(key=lambda n: n["id"])
        offset = body.get("offset", 0)
        require(type(offset) is int and offset >= 0)
        require(not offset or body.get("revision") == self.rev, "Drive changed. Refresh and retry.", 409)
        return {"items": [{k: v for k, v in n.items() if k not in ("pk", "version", "original")}
                          for n in visible[offset:offset+500]], "revision": self.rev,
                "more": len(visible) > offset+500,
                "bytes": sum(n.get("size", 0) for n in self.nodes.values() if n["kind"] == "file")}

    def apply(self, action, body):
        if action == "list":
            return self.listing(body)
        parent = body.get("parent", "")
        if action in ("folder", "upload", "rename"):
            name = body.get("name")
            require(isinstance(name, str) and 0 < len(name.strip()) <= 255 and
                    name.strip() not in (".", "..") and not re.search(r"[\x00-\x1f/\\]", name),
                    "Choose a name of 1–255 characters without slashes.")
            name = name.strip()
        if action in ("folder", "upload"):
            self.destination(parent)
            node = dict(id=uuid.uuid4().hex, pk=self.pk, parent=parent,
                        kind="folder", name=name, modified=self.now)
            if action == "upload":
                size = body.get("size")
                require(type(size) is int and 0 <= size <= LIMIT, "Files must be 5 GB or smaller.")
                node.update(kind="pending", size=size, expires=self.now + DAY, original=parent, parent="")
                # The browser supplies Content-Length. Signing it prevents larger uploads.
                url = s3.generate_presigned_url("put_object", Params={
                    "Bucket": BUCKET, "Key": self.key(node), "ContentLength": size,
                    "IfNoneMatch": "*", "ContentType": "application/octet-stream",
                }, ExpiresIn=600)
                self.save(node)
                return {"url": url, "id": node["id"]}
            self.save(node)
            return {"id": node["id"]}

        item = body.get("id")
        require(isinstance(item, str) and item in self.nodes, "Item unavailable.", 404)
        node = self.nodes[item]
        if action in ("restore", "complete"):
            pending = action == "complete"
            require(not node.get("purging") and node.get("expires", 0) > self.now
                    and (node["kind"] == "pending") == pending,
                    "This item is no longer available.", 409)
            original = node.pop("original")
            node["parent"] = original if original in self.nodes and self.visible(original) else ""
            del node["expires"]
            if pending:
                obj = s3.head_object(Bucket=BUCKET, Key=self.key(node))
                require(obj["ContentLength"] == node["size"], "Upload incomplete.", 409)
                node.update(kind="file", version=obj["VersionId"])
        else:
            require(self.visible(item), "Item unavailable.", 404)
            if action in ("download", "preview"):
                require(node["kind"] == "file")
                mime = PREVIEW.get(node["name"].split(".")[-1].lower())
                preview = action == "preview"
                require(not preview or mime, "Download this file to open it.")
                disposition = "inline" if preview else "attachment"
                url = s3.generate_presigned_url("get_object", Params={
                    "Bucket": BUCKET, "Key": self.key(node), "VersionId": node["version"],
                    "ResponseContentType": mime if preview else "application/octet-stream",
                    "ResponseContentDisposition": disposition + "; filename*=UTF-8''" + quote(node["name"]),
                    "ResponseCacheControl": "private, no-store",
                }, ExpiresIn=300)
                return {"url": url, "mime": mime}
            if action == "trash":
                node.update(expires=self.now + 30 * DAY, original=node["parent"], parent="")
            elif action == "move":
                self.destination(parent, item)
                node["parent"] = parent
            elif action == "rename":
                node["name"] = name
            else:
                raise Problem(400, "Unknown action.")
        node["modified"] = self.now
        self.save(node)
        return {}

    def purge(self):
        # Expired roots cannot be restored. Delete children first so retries are safe.
        expired = {i for i, n in self.nodes.items() if n.get("expires", self.now+1) <= self.now}
        if not expired:
            return
        # Fence off restores/finalizations that started just before the expiry boundary.
        # The revision transaction must succeed before any version is removed from S3.
        for item in expired:
            if not self.nodes[item].get("purging"):
                self.nodes[item]["purging"] = True
                self.save(self.nodes[item])
        for item in sorted(self.nodes, key=lambda i: len(self.ancestors(i)), reverse=True):
            if expired.isdisjoint(self.ancestors(item)):
                continue
            node = self.nodes[item]
            if node["kind"] != "folder":
                key = self.key(node)
                if node["kind"] == "pending":
                    versions = s3.list_object_versions(Bucket=BUCKET, Prefix=key).get("Versions", [])
                    for v in versions:
                        if v["Key"] == key:
                            s3.delete_object(Bucket=BUCKET, Key=key, VersionId=v["VersionId"])
                else:
                    s3.delete_object(Bucket=BUCKET, Key=key, VersionId=node["version"])
            self.save(node, remove=True)


def dispatch(email, body):
    admin = email == ADMIN
    action = body.get("action")
    if action in ("users", "access"):
        require(admin, "Administrator access required.", 403)
        if action == "access":
            target = gmail(body.get("email"))
            enabled = body.get("enabled")
            require(target != ADMIN and type(enabled) is bool)
            table.update_item(Key={"pk": USERS, "id": target}, UpdateExpression="SET enabled = :e",
                              ExpressionAttributeValues={":e": enabled})
        return {"users": [{"email": u["id"], "enabled": u["enabled"]} for u in records(USERS)]}
    owner = gmail(body.get("owner") or email)
    if owner != email:
        require(admin and action in ("list", "preview", "download") and get(USERS, owner),
                "Access denied.", 403)
    return dict(Drive(owner).apply(action, body), email=email, admin=admin, owner=owner)


def handler(event, context):
    if event.get("source") == "aws.events":
        for owner in [ADMIN] + [u["id"] for u in records(USERS)]:
            Drive(owner).purge()
        return
    try:
        claims = event.get("requestContext", {}).get("authorizer", {}).get("jwt", {}).get("claims", {})
        email = authorize(claims)
        raw = event.get("body") or ""
        require(len(raw) < 8192 and not event.get("isBase64Encoded"))
        body = json.loads(raw)
        require(isinstance(body, dict))
        status, result = 200, dispatch(email, body)
    except Problem as error:
        status, result = error.status, {"error": error.message}
    except (ValueError, RecursionError):
        status, result = 400, {"error": "Invalid request."}
    except ClientError as error:
        code = error.response["Error"]["Code"]
        if code in ("TransactionCanceledException", "ConditionalCheckFailedException"):
            status, result = 409, {"error": "Drive changed. Refresh and retry."}
        else:
            print("Storage error", code)
            status, result = 503, {"error": "Storage unavailable. Please retry."}
    return {"statusCode": status, "headers": {"content-type": "application/json",
            "cache-control": "no-store"}, "body": json.dumps(result, default=int)}
