# File Storage

The Angular route is `/storage`. Google Identity Services supplies a Google ID
token to the browser. API Gateway checks its signature, issuer, audience and
expiry using its [JWT authorizer](https://docs.aws.amazon.com/apigateway/latest/developerguide/http-api-jwt-authorizer.html).
Lambda checks verified Gmail ownership and the current DynamoDB allowlist on
each request. Only the configured administrator can approve or revoke addresses.
First use binds each approved address to its Google subject. Revocation keeps
the subject and files. Reapproval restores access to that same account.

Every user edits their own drive. The administrator can browse other drives,
see their bin entries, preview active files and download them. The admin cannot
edit another drive through the application. There are no public sharing links.
After a successful list the browser saves the Google ID token and session ID
in tab-scoped sessionStorage so the session survives refresh. Same-origin
scripts can read it. Keep the site's script policy restrictive. If storage
is blocked, the session stays in memory. A new tab can request a verified
session over BroadcastChannel. Both paths require fresh API and allowlist
checks and respect the original Google expiry. Signing out clears the saved
session and tells other open tabs sharing that session to sign out.

## Working with batches

- Up to four files transfer in parallel. Keep the tab open through the upload
  summary. Cancel remaining stops queued and in-flight transfers. Completed
  transfers are finalized, including any already being committed.
- Retry unfinished resubmits failed or cancelled files while this tab still has
  them. In a new session, select the same folder or files in the same location.
  An interrupted individual file starts again from the beginning.
- Folder uploads reuse matching paths. If the name and size match an existing
  file, the client compares a streaming checksum with the stored S3 ETag.
  This comparison is for accidental duplicate detection only. It relies on
  [single PUT uploads using SSE-S3](https://docs.aws.amazon.com/AmazonS3/latest/API/API_Object.html).
  Revisit the comparison before switching to multipart uploads or SSE-KMS.
  Different contents get a numbered filename. A second download request for
  the same item in the same tab prompts for confirmation. The browser does
  not tell the app whether an earlier download finished.
- After processing a batch, the app saves file paths, statuses and details in
  the owner's private upload history for 30 days. These records can outlive
  deleted files. Closing the tab or losing authorization before the report
  is saved can leave the report incomplete.
- Starred tracks favorites. Recent shows files modified in the past 30 days.
  Delete forever requires confirmation on a top-level recycle-bin item.
  Wait for acceptance before closing the tab. The API blocks restore and
  invokes the same Lambda asynchronously with the owner and item ID. Only
  a previously marked root can be processed. The worker deletes pinned
  versions in batches and commits catalog removals child-first. Daily
  cleanup resumes unfinished deletions if dispatch or execution fails.
- Used space includes live files and recoverable trash, including nested
  files in trashed folders. Pending deletion is tracked separately until
  cleanup finishes. Abandoned uploads are excluded and expire after a day.
  This is a catalog view, not a measure of billed S3 storage.

## Configure Google

1. Open [Google Auth Platform](https://console.cloud.google.com/auth/clients)
   in the intended Google Cloud project. Configure branding, support contact
   and an external audience for Gmail accounts. Use the
   [Google setup guide](https://developers.google.com/identity/gsi/web/guides/get-google-api-clientid).
2. Create a dedicated **Web application** OAuth client. Add
   `https://www.birajtiwari.com` under **Authorized JavaScript origins**.
   The button uses a popup callback. No Google Drive scope is needed.
3. Use only its public client ID ending in `.apps.googleusercontent.com`.
   Never commit a client secret, OAuth token or AWS credentials.

## Test and provision

Run from the repository root. The unit tests use simulated S3 and DynamoDB.

```sh
python3 -m venv .venv-drive
.venv-drive/bin/pip install -r storage/requirements-test.txt
.venv-drive/bin/python -m unittest discover -s storage -v
node --test scripts/cloudfront.test.mjs
npm test -- --watch=false --browsers=ChromeHeadless --include='src/app/storage/*.spec.ts'
python3 storage/render.py > /tmp/biraj-storage.yaml
cfn-lint --regions us-east-1 --template /tmp/biraj-storage.yaml infra/site.yaml
cfn-guard validate --rules infra/security.guard --data /tmp/biraj-storage.yaml --data infra/site.yaml
```

Use the existing AWS operator profile in `us-east-1`. The GitHub deployment role
cannot provision infrastructure. Review stack changes and account-aware
validation before execution. Set `GOOGLE_CLIENT_ID` to the dedicated client ID.

```sh
export AWS_PROFILE=biraj-website AWS_REGION=us-east-1
aws cloudformation deploy --stack-name biraj-site-storage \
  --template-file /tmp/biraj-storage.yaml --capabilities CAPABILITY_IAM \
  --parameter-overrides GoogleClientId="${GOOGLE_CLIENT_ID:?Set the web client ID}" \
  --no-execute-changeset
```

Review the generated change set, including IAM permissions and the default
admin address `tiwaribiraj8@gmail.com`. After executing it and waiting for stack
completion, get the public identifiers.

```sh
aws cloudformation describe-stacks --stack-name biraj-site-storage \
  --query 'Stacks[0].Outputs'
```

Use the output values for `StorageApiId` and `StorageBucket` as parameters on
the existing `biraj-site-web` stack with `infra/site.yaml`. Keep the existing
hosted zone and domain. Review and execute the update. This enables the Google,
API and bucket origins in CloudFront's content security policy. Wait for the
distribution to finish deploying.

Copy the JSON value of `BrowserConfig` into `public/storage.json`. It contains
only public identifiers. The client ID alone leaves authentication and uploads disabled until
the bucket and API identifiers are configured. A push to main publishes the frontend and this
file through the existing workflow. Backend updates require rendering and
applying the storage template separately.

## Production checks and limitations

- Sign in as the administrator, approve a second Gmail account under **Access**
  and check an unapproved account is rejected. Verify isolation, upload,
  preview, download, trash, restore and revocation with disposable sample files.
- Uploads use one conditional S3 PUT with signed content length up to
  5,000,000,000 bytes. Interrupted uploads need a retry. Use **Upload folder**
  for nested files. Empty directories need to be created manually.
- Select a filename or the eye icon to preview. The browser uses signed S3
  reads for private previews. HEIC and HEIF photos up to 32 MiB use native
  decoding or a same-origin worker loaded on demand. DNG and TIFF previews
  use embedded JPEGs within the first 32 MiB. AAE edit files and other text
  display the first 128 KiB as plain text. The original download stays available.
  The worker loads the unmodified CSP-compatible libheif module from
  [heic-to](https://github.com/hoppergee/heic-to). When upgrading the package,
  check its asset path in angular.json and refresh public/preview/heic-to.LICENSE.txt.
- Signed downloads and previews are bearer links valid for five minutes.
  Upload links last ten minutes. Revocation blocks new API requests, including
  upload completion. [Existing signed links](https://docs.aws.amazon.com/AmazonS3/latest/userguide/using-presigned-url.html)
  can still work until expiry. Long media playback may require reopening.
- Trash expires after 30 days. Daily cleanup removes expired object versions
  and pending uploads older than a day. Monitor Lambda errors and duration.
  Removing the stack retains the bucket and table but stops cleanup.
- There is no quota on total bytes. Stored files, trash, requests, downloads,
  database reads, backups and compute can generate charges. Review
  [S3 pricing](https://aws.amazon.com/s3/pricing/) and set billing alerts.
  This design loads one owner's metadata tree for each operation. For large
  file counts, use indexed folder queries and paginated cleanup workers.
