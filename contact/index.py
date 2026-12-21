"""Contact API. HTTP API input comes from the REST API proxy integration."""
import json
import logging
import os
import re
import time
import uuid
from collections import OrderedDict
from datetime import datetime, timezone
from urllib.request import Request, urlopen

import boto3

HOST = "www.birajtiwari.com"
ORIGIN = "https://" + HOST
SECRET = os.environ.get("TURNSTILE_SECRET", "")
table = boto3.resource("dynamodb").Table("ContactFormEntries")
attempts = OrderedDict()
logger = logging.getLogger()
logger.setLevel(logging.INFO)


def limited(ip):
    # Per warm Lambda instance. API Gateway also throttles across instances.
    now = time.monotonic()
    recent = [t for t in attempts.pop(ip, []) if now - t < 60]
    blocked = len(recent) >= 5
    if not blocked:
        recent.append(now)
    attempts[ip] = recent
    if len(attempts) > 1024:
        attempts.popitem(last=False)
    return blocked


def verify(token, ip, audit):
    request = Request("https://challenges.cloudflare.com/turnstile/v0/siteverify",
                      data=json.dumps(dict(secret=SECRET, response=token, remoteip=ip)).encode(),
                      headers={"Content-Type": "application/json"})
    audit["siteverify"] = "requested"
    with urlopen(request, timeout=4) as response:
        result = json.load(response)
    if result.get("success") is not True:
        audit["siteverify"] = "rejected"
        audit["codes"] = [code for code in result.get("error-codes", [])
                          if isinstance(code, str) and re.fullmatch("[a-z-]{1,48}", code)][:4]
        return False
    if result.get("hostname") != HOST or result.get("action") != "contact":
        audit["siteverify"] = "context_mismatch"
        return False
    audit["siteverify"] = "validated"
    return True


def handler(event, context):
    gateway = event.get("requestContext") or {}
    source = gateway.get("identity") or {}
    ip = source.get("sourceIp", "")
    headers = {k.lower(): v for k, v in (event.get("headers") or {}).items()}
    trace = context.aws_request_id
    start = time.monotonic()
    audit = dict(trace=trace, gateway=gateway.get("extendedRequestId"), sourceIp=ip,
                 userAgent=(source.get("userAgent") or "")[:160],
                 originMatches=headers.get("origin") == ORIGIN,
                 siteverify="not_called", turnstile="pending" if SECRET else "unconfigured")

    def respond(status, outcome, message):
        logger.info("contact", extra={"contact": dict(audit, status=status, outcome=outcome,
                    durationMs=int((time.monotonic() - start) * 1000))})
        response_headers = {"Access-Control-Allow-Origin": ORIGIN, "Content-Type": "application/json",
                            "Cache-Control": "no-store"}
        if status == 429:
            response_headers["Retry-After"] = "60"
        return {"statusCode": status, "headers": response_headers,
                "body": json.dumps(dict(message=message, reference=trace))}

    if not ip or event.get("httpMethod") != "POST":
        return respond(400, "invalid_request", "Invalid request.")
    if limited(ip):
        return respond(429, "rate_limit", "Please wait a minute before sending again.")
    if not audit["originMatches"]:
        return respond(403, "origin", "Use the contact form on www.birajtiwari.com.")
    if headers.get("content-type", "").split(";")[0].strip().lower() != "application/json":
        return respond(415, "content_type", "Expected JSON.")
    raw = event.get("body") or ""
    if event.get("isBase64Encoded") or not isinstance(raw, str) or len(raw) > 32768:
        return respond(413, "size", "Please shorten your message.")
    try:
        body = json.loads(raw)
    except (ValueError, RecursionError):
        body = None
    if not isinstance(body, dict):
        return respond(400, "json", "Invalid request.")
    if body.get("website"):
        return respond(400, "honeypot", "Please check the form fields.")
    fields = {}
    for key, maximum in (("name", 100), ("email", 254), ("message", 5000)):
        value = body.get(key)
        if not isinstance(value, str) or not 0 < len(value.strip()) <= maximum or "\x00" in value:
            return respond(400, "invalid_" + key, "Check your name, email and message.")
        fields[key] = value.strip()
    if (not re.fullmatch(r"[^@\s]+@[^@\s]+\.[^@\s]+", fields["email"])
            or re.search(r"[\r\n]", fields["name"])):
        return respond(400, "identity", "Check your name and email address.")
    audit["messageLength"] = len(fields["message"])
    if not any(c.isalpha() for c in fields["message"]):
        return respond(400, "no_text", "Please include a few words about your inquiry.")
    if not SECRET:
        return respond(503, "configuration_error", "Verification unavailable. Please use the email link.")
    token = body.get("turnstile")
    if not isinstance(token, str) or not 0 < len(token) <= 2048:
        return respond(403, "challenge_missing", "Refresh the page and complete verification.")
    try:
        valid = verify(token, ip, audit)
    except Exception:
        return respond(503, "verification_unavailable", "Verification unavailable. Please retry.")
    audit["turnstile"] = "passed" if valid else "failed"
    if not valid:
        return respond(403, "challenge_failed", "Please repeat verification.")
    try:
        table.put_item(Item=dict(fields, id=str(uuid.uuid4()), reference=trace,
                                 timestamp=datetime.now(timezone.utc).isoformat()))
    except Exception:
        return respond(503, "storage_error", "Could not save your message. Please retry.")
    return respond(200, "accepted", "Message sent successfully.")
