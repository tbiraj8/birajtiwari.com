"""Private drive HTTP API and scheduled recycle bin cleanup."""
import base64
from datetime import datetime, timezone
import json
import os
import re
import time
import uuid
from urllib.parse import quote

import boto3
from boto3.dynamodb.types import TypeSerializer
from botocore.config import Config
from botocore.exceptions import BotoCoreError, ClientError

ADMIN = os.environ["ADMIN"].lower()
BUCKET = os.environ["BUCKET"]
TABLE = os.environ["TABLE"]
DAY = 86400
CHUNK = 16 * 1024 * 1024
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


def queue_delete(owner, item):
    # The catalog already holds the irreversible decision. A dispatch failure
    # leaves it available for the scheduled cleanup, even if the client exits.
    try:
        client = boto3.client("lambda", config=Config(
            connect_timeout=1, read_timeout=2, retries={"max_attempts": 0}))
        client.invoke(FunctionName=os.environ["AWS_LAMBDA_FUNCTION_NAME"], InvocationType="Event",
                      Payload=json.dumps(dict(source="drive.delete", owner=owner, id=item)).encode())
    except (ClientError, BotoCoreError) as error:
        print("Deletion deferred to scheduled cleanup", type(error).__name__)


def upload_history(email, body):
    # Store small, owner-only reports separately from the working file tree.
    pk = "uploads#" + email
    now = int(time.time())
    if body["action"] == "report":
        batch, part, rows = body.get("batch"), body.get("part"), body.get("rows")
        require(isinstance(batch, str) and re.fullmatch(r"[0-9]{13}-[a-f0-9-]{36}", batch))
        require(type(part) is int and 0 <= part < 1000000)
        require(isinstance(rows, list) and 1 <= len(rows) <= 25)
        for row in rows:
            require(isinstance(row, dict) and set(row) == {"path", "status", "detail"})
            require(all(isinstance(x, str) for x in row.values()))
            require(len(row["path"]) <= 1024 and len(row["detail"]) <= 384)
            require(row["status"] in ("uploaded", "failed", "skipped", "cancelled"))
        table.put_item(Item=dict(pk=pk, id=f"{batch}#{part:06}", rows=rows,
                                  batch=batch, expires=now + 30 * DAY))
        return {}
    args = dict(KeyConditionExpression="pk = :p", ExpressionAttributeValues={":p": pk},
                ConsistentRead=True, ScanIndexForward=False, Limit=12)
    cursor = body.get("cursor")
    if cursor:
        require(isinstance(cursor, str) and len(cursor) < 100)
        args["ExclusiveStartKey"] = {"pk": pk, "id": cursor}
    page = table.query(**args)
    return {"parts": [dict(batch=r["batch"], rows=r["rows"]) for r in page["Items"]
                      if r["expires"] > now],
            "cursor": page.get("LastEvaluatedKey", {}).get("id")}


class Drive:
    """Read a user's tree consistently and serialize edits across tabs using a revision."""
    def __init__(self, owner, *, read_path=None):
        self.owner = owner
        self.pk = "drive#" + owner
        state = get(self.pk, "rev") or {}
        self.rev = state.get("value", 0)
        self.quota = state.get("quota", 0)
        if read_path is None:
            self.nodes = {r["id"]: r for r in records(self.pk) if r["id"] != "rev"}
        else:
            # Signed reads need only the file and its ancestors to check visibility.
            self.nodes = {}
            while read_path:
                require(isinstance(read_path, str) and read_path != "rev" and read_path not in self.nodes,
                        "Item unavailable.", 404)
                node = get(self.pk, read_path)
                require(node, "Item unavailable.", 404)
                self.nodes[read_path] = node
                read_path = node["parent"]
        require(self.revision() == self.rev, "Drive changed. Refresh and retry.", 409)
        self.now = int(time.time())

    def revision(self):
        return (get(self.pk, "rev") or {}).get("value", 0)

    def save(self, node):
        edit = {"Put": {"TableName": TABLE, "Item": encode(node)}}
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
        visible = []
        used = bin_bytes = cleanup_bytes = cleanup_items = 0
        for n in self.nodes.values():
            if n["kind"] == "pending":
                continue
            root = self.nodes[self.ancestors(n["id"])[-1]]
            size = n.get("size", 0)
            if root.get("purging") or root.get("expires", self.now + 1) <= self.now:
                cleanup_bytes += size
                cleanup_items += 1
                continue
            used += size
            if root.get("expires"):
                bin_bytes += size
                if n is not root:
                    continue
            visible.append(n)
        cleanup_total = sum(n.get("cleanupTotal", 0) for n in self.nodes.values() if n.get("purging"))
        visible.sort(key=lambda n: n["id"])
        offset = body.get("offset", 0)
        require(type(offset) is int and offset >= 0)
        require(not offset or body.get("revision") == self.rev, "Drive changed. Refresh and retry.", 409)
        return {"items": [{k: v for k, v in n.items() if k not in ("pk", "version", "original", "etag")}
                          for n in visible[offset:offset+500]], "revision": self.rev,
                "more": len(visible) > offset+500,
                "bytes": used, "binBytes": bin_bytes, "quota": self.quota,
                "reserved": sum(n.get("size", 0) for n in self.nodes.values() if n["kind"] == "pending"),
                "cleanupBytes": cleanup_bytes, "cleanupItems": cleanup_items,
                "cleanupTotal": max(cleanup_items, cleanup_total)}

    def reserve(self, size):
        if self.quota:
            total = sum(n.get("size", 0) for n in self.nodes.values())
            require(total + size <= self.quota,
                    "Storage limit exceeded. The bin and unfinished transfers also count.", 409)

    def duplicate(self, parent, name, size, digest):
        # Single PUTs use SSE-S3 ETags. Multipart records keep the whole-file MD5.
        for n in self.nodes.values():
            if (n["parent"] != parent or n["kind"] != "file" or n.get("expires")
                    or name not in (n["name"], n.get("sourceName")) or n["size"] != size):
                continue
            if not digest:
                return {"compare": True}
            etag = n.get("etag")
            if not etag:
                obj = s3.head_object(Bucket=BUCKET, Key=self.key(n), VersionId=n["version"])
                etag = obj["ETag"].strip('"')
            if etag == digest:
                return {"skipped": True, "id": n["id"], "name": n["name"]}
        return None

    def available_name(self, parent, name):
        names = {n["name"] for n in self.nodes.values()
                 if n["parent"] == parent and n["kind"] != "pending" and not n.get("expires")}
        stem, dot, ext = name.rpartition(".")
        if not stem or len(ext) > 32:
            stem, dot, ext = name, "", ""
        candidate, seq = name, 2
        while candidate in names:
            suffix = f" ({seq}){dot}{ext}"
            candidate = stem[:255-len(suffix)] + suffix
            seq += 1
        return candidate

    def multipart_args(self, node):
        return dict(Bucket=BUCKET, Key=self.key(node), UploadId=node["uploadId"])

    def parts(self, node):
        try:
            return s3.list_parts(**self.multipart_args(node)).get("Parts", [])
        except ClientError as error:
            if error.response["Error"]["Code"] != "NoSuchUpload":
                raise
            # Completion may have succeeded before the catalog commit.
            return None

    def begin(self, node, body, parent):
        digest, hashes = body.get("digest"), body["parts"]
        require(node["size"] > CHUNK and isinstance(hashes, list)
                and len(hashes) == (node["size"] + CHUNK - 1) // CHUNK
                and all(isinstance(h, str) and re.fullmatch("[a-f0-9]{32}", h)
                        for h in [digest, *hashes]))
        for old in self.nodes.values():
            if (old.get("uploadId") and old.get("original") == parent
                    and not old.get("purging") and old["expires"] > self.now
                    and old["size"] == node["size"] and old["name"] == node["name"]
                    and old["digest"] == digest and old["hashes"] == hashes):
                parts = self.parts(old)
                done = (list(range(1, len(hashes)+1)) if parts is None else
                        [p["PartNumber"] for p in parts
                         if p["ETag"].strip('"') == hashes[p["PartNumber"]-1]])
                return dict(id=old["id"], done=done)
        self.reserve(node["size"])
        upload = s3.create_multipart_upload(Bucket=BUCKET, Key=self.key(node),
                                            ContentType="application/octet-stream")
        node.update(uploadId=upload["UploadId"], digest=digest, hashes=hashes)
        try:
            self.save(node)
        except Exception:
            s3.abort_multipart_upload(**self.multipart_args(node))
            raise
        return dict(id=node["id"], done=[])

    def sign_parts(self, node, numbers):
        require(node.get("uploadId") and not node.get("purging") and node["expires"] > self.now,
                "Upload expired. Select the file again.", 409)
        self.destination(node["original"])
        require(isinstance(numbers, list) and 0 < len(numbers) <= 16)
        urls = []
        for n in numbers:
            require(type(n) is int and 1 <= n <= len(node["hashes"]))
            length = min(CHUNK, int(node["size"]) - (n-1)*CHUNK)
            checksum = base64.b64encode(bytes.fromhex(node["hashes"][n-1])).decode()
            params = dict(self.multipart_args(node), PartNumber=n, ContentLength=length,
                          ContentMD5=checksum)
            urls.append(dict(url=s3.generate_presigned_url("upload_part", Params=params,
                                                           ExpiresIn=1800), checksum=checksum))
        return {"urls": urls}

    def finish_parts(self, node):
        parts = self.parts(node)
        if parts is not None:
            require([p["ETag"].strip('"') for p in parts] == node["hashes"]
                    and sum(p["Size"] for p in parts) == node["size"],
                    "Upload incomplete. Retry unfinished files.", 409)
            manifest = [dict(PartNumber=p["PartNumber"], ETag=p["ETag"]) for p in parts]
            s3.complete_multipart_upload(**self.multipart_args(node),
                                         MultipartUpload={"Parts": manifest}, IfNoneMatch="*")
        del node["uploadId"], node["hashes"]

    def duplicates(self):
        sizes = {}
        for n in self.nodes.values():
            if n["kind"] == "file" and self.visible(n["id"]):
                sizes.setdefault(n["size"], []).append(n)
        groups = {}
        for size, files in sizes.items():
            if len(files) < 2:
                continue
            for n in files:
                digest = n.get("etag")
                if not digest:
                    digest = s3.head_object(Bucket=BUCKET, Key=self.key(n),
                                            VersionId=n["version"])["ETag"].strip('"')
                groups.setdefault((size, digest), []).append(n["id"])
        return {"groups": [ids for ids in groups.values() if len(ids) > 1], "revision": self.rev}

    def apply(self, action, body):
        if action == "duplicates":
            return self.duplicates()
        if action == "list":
            return self.listing(body)
        parent = body.get("parent", "")
        if action in ("folder", "upload", "rename"):
            name = body.get("name")
            require(isinstance(name, str) and 0 < len(name.strip()) <= 255 and
                    name.strip() not in (".", "..") and not re.search(r"[\x00-\x1f/\\]", name),
                    "Choose a name of 1 to 255 characters without slashes.")
            name = name.strip()
        if action in ("folder", "upload"):
            self.destination(parent)
            if action == "folder" and body.get("reuse") is True:
                for existing in self.nodes.values():
                    if (existing["kind"] == "folder" and not existing.get("expires")
                            and existing["name"] == name and existing["parent"] == parent):
                        return {"id": existing["id"]}
            node = dict(id=uuid.uuid4().hex, pk=self.pk, parent=parent,
                        kind="folder", name=name, modified=self.now)
            if action == "upload":
                size = body.get("size")
                require(type(size) is int and 0 <= size <= LIMIT, "Files must be 5 GB or smaller.")
                if body.get("deduplicate") is True:
                    digest = body.get("digest")
                    require(digest is None or (isinstance(digest, str) and re.fullmatch("[a-f0-9]{32}", digest)))
                    match = self.duplicate(parent, name, size, digest)
                    if match:
                        return match
                    node["deduplicate"] = True
                node.update(kind="pending", size=size, expires=self.now + DAY, original=parent, parent="")
                if "parts" in body:
                    return self.begin(node, body, parent)
                self.reserve(size)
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
        if action == "parts":
            return self.sign_parts(node, body.get("numbers"))
        if action == "delete":
            require(node["kind"] != "pending" and node.get("expires") and not node.get("purging"),
                    "Only items in the recycle bin can be permanently deleted.", 409)
            require(body.get("confirm") is True and body.get("expires") == node["expires"],
                    "Refresh the recycle bin and confirm the deletion again.", 409)
            # Persist the irreversible decision before removing any S3 versions.
            # Scheduled cleanup resumes if the request is interrupted.
            node.update(expires=self.now, purging=True,
                        cleanupTotal=sum(self.ancestors(i)[-1] == item for i in self.nodes))
            self.save(node)
            queue_delete(self.owner, item)
            return {"deleting": True}
        if action == "complete" and node["kind"] == "file" and self.visible(item):
            return {"name": node["name"]}
        if action in ("restore", "complete"):
            pending = action == "complete"
            require(not node.get("purging") and node.get("expires", 0) > self.now
                    and (node["kind"] == "pending") == pending,
                    "This item is no longer available.", 409)
            original = node.pop("original")
            if pending:
                self.destination(original)
            node["parent"] = original if original in self.nodes and self.visible(original) else ""
            del node["expires"]
            if pending:
                if node.get("uploadId"):
                    self.finish_parts(node)
                obj = s3.head_object(Bucket=BUCKET, Key=self.key(node))
                require(obj["ContentLength"] == node["size"], "Upload incomplete.", 409)
                etag = node.pop("digest", None) or obj["ETag"].strip('"')
                if node.pop("deduplicate", False):
                    # Another tab may have finished a matching upload during the PUT.
                    match = self.duplicate(node["parent"], node["name"], node["size"], etag)
                    if match:
                        # The persisted pending record expires with other abandoned PUTs.
                        return match
                    new_name = self.available_name(node["parent"], node["name"])
                    if new_name != node["name"]:
                        node["sourceName"], node["name"] = node["name"], new_name
                node.update(kind="file", version=obj["VersionId"], etag=etag)
        else:
            require(self.visible(item), "Item unavailable.", 404)
            if action == "copy":
                self.destination(parent)
                target = dict(pk=self.pk, id=uuid.uuid4().hex, parent=parent, modified=self.now,
                              kind=node["kind"], name=self.available_name(parent, node["name"]))
                if node["kind"] == "file":
                    self.reserve(node["size"])
                    # Reserve a cleanup record before touching S3. A failed copy
                    # or conflicting catalog edit will expire with abandoned PUTs.
                    self.save(dict(target, kind="pending", parent="", original=parent,
                                   expires=self.now + DAY, size=node["size"]))
                    result = s3.copy_object(Bucket=BUCKET, Key=self.key(target), CopySource={
                        "Bucket": BUCKET, "Key": self.key(node), "VersionId": node["version"]})
                    target.update(size=node["size"], version=result["VersionId"],
                                  etag=node.get("etag") or result["CopyObjectResult"]["ETag"].strip('"'))
                self.save(target)
                return {"id": target["id"]}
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
            if action == "star":
                require(type(body.get("starred")) is bool)
                node["starred"] = body["starred"]
                self.save(node)
                return {}
            if action == "trash":
                node.update(expires=self.now + 30 * DAY, original=node["parent"], parent="")
            elif action == "move":
                self.destination(parent, item)
                node["parent"] = parent
            elif action == "rename":
                node["name"] = name
                node.pop("sourceName", None)
            else:
                raise Problem(400, "Unknown action.")
        node["modified"] = self.now
        self.save(node)
        return {"name": node["name"]} if action == "complete" else {}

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
        self.remove_trees(expired)

    def remove_trees(self, expired):
        # Only immutable, fenced trees can be removed. Keep parents until all
        # children have been removed so worker retries can resume from any batch.
        require(all(self.nodes[i].get("purging") and not self.nodes[i]["parent"]
                    and self.nodes[i]["expires"] <= self.now for i in expired))
        trees = [(len(path), item) for item in self.nodes
                 if (path := self.ancestors(item))[-1] in expired]
        trees.sort(reverse=True)
        for start in range(0, len(trees), 90):
            deletes, versions = [], []
            for _, item in trees[start:start+90]:
                node = self.nodes[item]
                key = self.key(node)
                if node["kind"] == "pending":
                    if node.get("uploadId"):
                        try:
                            s3.abort_multipart_upload(**self.multipart_args(node))
                        except ClientError as error:
                            if error.response["Error"]["Code"] != "NoSuchUpload":
                                raise
                    for v in s3.list_object_versions(Bucket=BUCKET, Prefix=key).get("Versions", []):
                        if v["Key"] == key:
                            versions.append(dict(Key=key, VersionId=v["VersionId"]))
                elif node["kind"] == "file":
                    versions.append(dict(Key=key, VersionId=node["version"]))
                deletes.append({"Delete": {"TableName": TABLE, "Key": encode(dict(pk=self.pk, id=item))}})
            for offset in range(0, len(versions), 1000):
                result = s3.delete_objects(Bucket=BUCKET, Delete={
                    "Objects": versions[offset:offset+1000], "Quiet": True})
                if result.get("Errors"):
                    raise RuntimeError("Version deletion incomplete")
            # No writer can reattach these IDs after the root was fenced.
            # Increment atomically so unrelated uploads cannot starve cleanup.
            db.transact_write_items(TransactItems=deletes + [{"Update": {
                "TableName": TABLE, "Key": encode(dict(pk=self.pk, id="rev")),
                "UpdateExpression": "ADD #v :one", "ExpressionAttributeNames": {"#v": "value"},
                "ExpressionAttributeValues": encode({":one": 1}),
            }}])


def traffic(distribution):
    # Complete UTC days only. Missing observations are different from zero requests.
    end = int(time.time()) // DAY * DAY
    start = end - 14 * DAY
    client = boto3.client("cloudwatch", region_name="us-east-1")
    days = {t: dict(date=datetime.fromtimestamp(t, timezone.utc).date().isoformat(),
                    requests=None, downloaded=None) for t in range(start, end, DAY)}
    for name, field in (("Requests", "requests"), ("BytesDownloaded", "downloaded")):
        response = client.get_metric_statistics(
            Namespace="AWS/CloudFront", MetricName=name, Period=DAY, Statistics=["Sum"],
            StartTime=datetime.fromtimestamp(start, timezone.utc),
            EndTime=datetime.fromtimestamp(end, timezone.utc),
            Dimensions=[dict(Name="DistributionId", Value=distribution), dict(Name="Region", Value="Global")])
        for point in response["Datapoints"]:
            stamp = int(point["Timestamp"].timestamp()) // DAY * DAY
            if stamp in days:
                days[stamp][field] = int(point["Sum"])
    return {"days": list(days.values())}


def dispatch(email, body):
    admin = email == ADMIN
    action = body.get("action")
    distribution = os.environ.get("WEBSITE_DISTRIBUTION")
    if action == "analytics":
        require(admin, "Administrator access required.", 403)
        require(distribution, "Website analytics is disabled.", 404)
        return traffic(distribution)
    if action == "quota":
        require(admin, "Administrator access required.", 403)
        target, quota = gmail(body.get("email")), body.get("quota")
        require(target != ADMIN and get(USERS, target) and type(quota) is int and 0 <= quota <= 10**15)
        # Serialize quota changes with all catalog writes, including pending upload reservations.
        table.update_item(Key={"pk": "drive#" + target, "id": "rev"},
                          UpdateExpression="SET quota = :q ADD #v :one",
                          ExpressionAttributeNames={"#v": "value"},
                          ExpressionAttributeValues={":q": quota, ":one": 1})
        return {}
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
    if action == "audit":
        require(owner == email, "Access denied.", 403)
        page = table.query(KeyConditionExpression="pk = :pk",
                           ExpressionAttributeValues={":pk": "audit#" + email},
                           ConsistentRead=True, ScanIndexForward=False, Limit=100)
        return {"events": [{k: row[k] for k in ("id", "date", "actor", "action", "item")}
                           for row in page["Items"] if row["expires"] > time.time()]}
    if action in ("report", "history"):
        require(owner == email, "Access denied.", 403)
        return upload_history(email, body)
    if owner != email:
        require(admin and action in ("list", "preview", "download") and get(USERS, owner),
                "Access denied.", 403)
    path = (body.get("id") or "") if action in ("preview", "download") else None
    result = Drive(owner, read_path=path).apply(action, body)
    if action == "list" and admin and distribution:
        result["analytics"] = True
    # Record issuance, not completion. Avoid persisting file names, URLs or tokens.
    if action in ("preview", "download") or (owner != email and action == "list" and not body.get("offset")):
        now = int(time.time())
        table.put_item(Item=dict(pk="audit#" + owner, id=str(time.time_ns()) + "-" + uuid.uuid4().hex,
                                 date=now, actor=email, action=action, item=path or "", expires=now + 30 * DAY))
    return dict(result, email=email, admin=admin, owner=owner)


def handler(event, context):
    if event.get("source") == "drive.delete":
        drive = Drive(gmail(event["owner"]))
        item = event["id"]
        node = drive.nodes.get(item)
        if node and node.get("purging") and node["kind"] != "pending":
            drive.remove_trees({item})
        return
    if event.get("source") == "aws.events":
        for owner in [ADMIN] + [u["id"] for u in records(USERS)]:
            Drive(owner).purge()
            for prefix in ("uploads#", "audit#"):
                for part in records(prefix + owner):
                    if part["expires"] <= time.time():
                        table.delete_item(Key={"pk": part["pk"], "id": part["id"]})
        return
    try:
        claims = event.get("requestContext", {}).get("authorizer", {}).get("jwt", {}).get("claims", {})
        email = authorize(claims)
        raw = event.get("body") or ""
        require(len(raw) < 65536 and not event.get("isBase64Encoded"))
        body = json.loads(raw)
        require(isinstance(body, dict))
        require(len(raw) < 8192 or body.get("action") == "report"
                or (body.get("action") == "upload" and len(raw) < 16384))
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
