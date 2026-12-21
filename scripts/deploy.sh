#!/usr/bin/env bash
set -euo pipefail

: "${SITE_BUCKET:?Set SITE_BUCKET to the website stack bucket output}"
: "${CLOUDFRONT_DISTRIBUTION_ID:?Set CLOUDFRONT_DISTRIBUTION_ID to the website stack distribution output}"

site_output="dist/client/browser"
pages=(storage.html storage-project.html resume.html architecture.html agent-evaluation.html index.html)
for page in "${pages[@]}"; do
  test -s "$site_output/$page"
done
test -s "$site_output/favicon.ico"

# Assets first; preserve older bundles for browsers with the previous page open.
aws s3 sync "$site_output/" "s3://$SITE_BUCKET/" \
  --exclude "*.html" --include "blog/*.html" --cache-control 'public,max-age=300' --only-show-errors

# Entry point last, after every referenced bundle has been uploaded.
for page in "${pages[@]}"; do
  aws s3 cp "$site_output/$page" "s3://$SITE_BUCKET/$page" \
  --content-type 'text/html; charset=utf-8' \
  --cache-control 'no-cache,max-age=0,must-revalidate' --only-show-errors
done

invalidation_id="$(aws cloudfront create-invalidation \
  --distribution-id "$CLOUDFRONT_DISTRIBUTION_ID" --paths '/*' \
  --query Invalidation.Id --output text)"
aws cloudfront wait invalidation-completed \
  --distribution-id "$CLOUDFRONT_DISTRIBUTION_ID" --id "$invalidation_id"

curl --fail --silent --show-error --retry 6 --retry-delay 10 --retry-all-errors \
  --max-time 20 --output /dev/null https://www.birajtiwari.com/
printf 'Deployed https://www.birajtiwari.com/\n'
