# birajtiwari.com

Angular portfolio at **https://www.birajtiwari.com**, deployed with GitHub Actions,
private Amazon S3, CloudFront, ACM HTTPS, and Route 53. The apex domain redirects
to `www`. No application server is required.

## Development

Use Node.js 22 (`nvm use`), then `npm ci` and `npm start`. The local site runs at
`http://localhost:4200`. Edit `src/app/components/homepage/` for portfolio content,
`src/assets/` for images, and `public/` for the favicon and other public files.

```sh
npm run build -- --configuration production
node --test scripts/*.test.mjs
```

Production output: `dist/client/browser/`. Critical-CSS and font inlining are
disabled to avoid build-time font downloads and inline script event handlers
that conflict with the Content Security Policy.

## Search visibility and rollout

Use the npm build command above. Its postbuild step adds readable public HTML
and creates separate entry points for the private drive and the storage case
study. Keep public/llm.txt and public/llms.txt identical. Both are public and
must contain only information suitable for the portfolio. The workflow checks
their links and verifies route metadata and the sitemap.

For the first rollout, update the storage backend first, then publish the
website build including storage.html and storage-project.html. Apply the
updated infra/site.yaml routing function only after those objects are
available. Check the live HTML for /, /projects/storage and /storage (noindex)
and check that /robots.txt, /sitemap.xml, /llm.txt and /llms.txt return text
or XML rather than an Angular shell. The last four routes should stay public.

To measure search performance, compare equal 28-day periods in Search Console
before and after release. Track clicks and impressions per public page, and
separate name searches from technical queries. Raw HTTP requests also count
bots, assets and repeat visits.

## Automatic deployment

Push or merge to `main` to build and publish. Pull requests build and test without
deploying. A manual GitHub Actions run on `main` also deploys. Deployments are
serialized, publish assets before HTML, wait for CloudFront invalidation, and
check the public HTTPS URL.

GitHub uses OIDC temporary credentials. No AWS access keys or root credentials
belong in this repository or its secrets. The role can only list/read/write this
site's S3 objects and invalidate this site's CloudFront distribution. It cannot
administer infrastructure or delete objects.

Set these repository **Actions variables**, not secrets:

| Variable | Value source |
| --- | --- |
| `AWS_ROLE_ARN` | `DeployRoleArn` from `biraj-site-github` |
| `SITE_BUCKET` | `BucketName` from `biraj-site-web` |
| `CLOUDFRONT_DISTRIBUTION_ID` | `DistributionId` from `biraj-site-web` |

The previous workflow's `AWS_ROLE_ARN` secret is no longer consumed.

## Infrastructure

Apply template changes separately with an authenticated AWS operator after
reviewing the CloudFormation change set. All stacks use **us-east-1**, required
for CloudFront's ACM certificate.

| Stack | Template | Purpose |
| --- | --- | --- |
| `biraj-site-dns` | `infra/dns.yaml` | Retained public DNS zone |
| `biraj-site-web` | `infra/site.yaml` | Private origin, TLS, CloudFront, aliases |
| `biraj-site-github` | `infra/github-deploy.yaml` | Restricted GitHub deployment role |

Fresh setup sequence:

1. Deploy `infra/dns.yaml`. Set the registrar's four nameservers to its
   `NameServers` output and wait for delegation to propagate.
2. Deploy `infra/site.yaml`, passing the DNS stack's `HostedZoneId`. ACM creates
   its DNS validation records; wait for certificate issuance and stack completion.
3. Deploy `infra/github-deploy.yaml` with the site outputs, the existing GitHub
   OIDC provider ARN, and the exact repository subject. This repository uses
   `repo:tbiraj8/birajtiwari.com:ref:refs/heads/main`. The OIDC audience must be
   `sts.amazonaws.com`. Do not duplicate the account-wide provider.
4. Set the three Actions variables and run the deployment workflow.

The local AWS profile for this setup is `biraj-website`. Retrieve output values:

```sh
aws cloudformation describe-stacks --stack-name biraj-site-web \
  --region us-east-1 --profile biraj-website --query 'Stacks[0].Outputs'
```

The setup uses fresh stack names and preserves older stacks and buckets. Do not
deploy these templates over legacy resources without inspecting their ownership.
Changing the domain also requires coordinated registrar, redirect, certificate,
CSP, and deployment-health-check changes.

## Validation

Schema validation uses `cfn-lint==1.57.0`; security checks use AWS `cfn-guard`
3.2.1 and the repository's `infra/security.guard` rules. These focused invariants
are not a comprehensive compliance certification. CloudFormation change sets
provide additional account-aware validation before provisioning.

```sh
cfn-lint --regions us-east-1 --template infra/dns.yaml infra/site.yaml infra/github-deploy.yaml
cfn-guard validate --rules infra/security.guard \
  --data infra/dns.yaml --data infra/site.yaml --data infra/github-deploy.yaml
```

## Recovery and operations

Revert a bad commit and push the revert to `main` to rebuild and redeploy it.
Old hashed bundles remain available for visitors with older pages open. S3
versioning preserves overwritten versions for 90 days. Deployment deliberately
does not delete old bundles; clean them up separately after reviewing releases.

The site bucket and DNS zone survive stack deletion and continue to incur
charges until explicitly removed. Usage-based AWS hosting and DNS charges apply.
CloudFront metrics and CloudTrail event history are available. This setup does
not enable a durable CloudTrail trail, paid WAF/Shield Advanced, or request access
logs; add those if operational needs require them.

The existing contact form uses a separately managed API Gateway endpoint in
`src/service/api.service.ts`. Its backend is outside the hosting stacks. If that
endpoint changes, update the CloudFront CSP `connect-src` directive as well.

## Private file storage

See [File Storage setup and operations](storage/README.md) for Google sign-in,
the separate private storage stack, CloudFront configuration and tests.
