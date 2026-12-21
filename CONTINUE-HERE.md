# Biraj Tiwari portfolio roadmap

Resume prompt — “Read CONTINUE-HERE.md, check git status and the latest validation notes, then implement the first unfinished priority. Validate each change before continuing and update this file as you go.”

Starting revision `efe764d`. Work sequentially in the existing Angular app. The prior homepage refresh is complete. Local work survives a chat reset in this workspace. Check the working tree for partial edits before starting a step. A push to main automatically publishes the frontend. This task covers implementation and validation locally. Record releases separately.

## Current checkpoint, December 21, 2026

All seven priorities implemented and tested locally. Check git status and git log -1 for the release commit. No cloud resources provisioned. Release pending user request. Preserve the existing infrastructure. When publishing, review all new files, ship the frontend and confirm the new HTML files exist before switching CloudFront routing via the existing web stack. Its CSP update enables the GitHub refresh button. Then optionally enable admin metrics on the existing storage stack per storage/README.md. Review change sets for unexpected additions or replacements. Verify production links, refreshed repositories, admin access and denied member access. No real CloudWatch data or native model was used for local tests.

## Queue

1. [x] Agent evaluation playground — compare simulated agents on synthetic tasks, score checks, inspect traces, latency, cost and regressions.
2. [x] Architecture visualizations — explore request paths and failure recovery for gateways, trading, storage and evaluation.
3. [x] Engineering blog — publish original technical articles at stable routes with links, metadata and crawlable text.
4. [x] Ask Biraj — source answers from approved public portfolio facts, handle unknown questions and keep private drive data out.
5. [x] Live GitHub projects — public repositories only, useful fallbacks and freshness information.
6. [x] Private analytics — use administrator authorization, minimize collected data and verify access denial.
7. [x] Recruiter mode — role-specific résumé highlights, print, PDF and contact links.

## Validation

Use Node 22 per .nvmrc. Run `node_modules/.bin/ng test --watch=false --browsers=ChromeHeadless --progress=false`, `npm run build -- --configuration production`, `node --test scripts/*.test.mjs` and `git diff --check`. Preview with `npm start -- --host 127.0.0.1 --port 4267` if not already running. Test mobile and desktop. Backend tests use simulated AWS per storage/README.md. Existing storage stylesheet has a warning. The AWS operator session previously expired, and production CloudFront still uses the homepage shell for extensionless paths until infra/site.yaml is applied. Keep credentials out of the repository.

## Progress
- 7 complete locally — /resume role filters, full PDF, print and contact. Both labs and résumé have static metadata and dedicated HTML. Chrome passed 55 tests including widths 320, 390, 768 and 1280. Production build, 10 Node tests, shell syntax, template lint and Guard and git diff --check passed.
- 6 complete locally — Admin-only Website traffic in /storage. 53 Chrome and 21 simulated backend tests passed, both templates passed cfn-lint and Guard. Optional WebsiteDistributionId on existing storage stack enables two regional CloudWatch reads per view. See storage/README.md.
- 5 complete locally — GitHub snapshot plus refresh under /#github. Browser API returned four public projects. 52 Chrome tests and site lint and Guard passed. Live refresh needs infra/site.yaml policy rollout. Next, priority 6.
- 4 complete locally — Ask Biraj is under /#ask. Uses an already available browser model to select approved answers, otherwise keyword search. Fixed dismissal during model startup. 50 Chrome tests passed with mocked model responses. Next, priority 5.
- 3 complete locally — /blog/index.html plus three standalone articles. All four paths returned HTTP 200 locally. Build and eight routing and discovery tests passed. Next, priority 4.
- 2 complete locally — /labs/architecture. Four normal and recovery paths, manual stepping, replay and pause. 47 Chrome tests passed. Next, priority 3.
- 1 complete locally — /labs/agent-evaluation. Three scenarios, nine replays and three scored rules per task. 45 Chrome tests passed. Desktop checked in Chrome. Next, priority 2.



---

## Historical notes from before the redesign

# Portfolio redesign checkpoint

## Phase 1 — homepage visual refresh

Implemented a dark navy / mint editorial design: responsive navigation, a strong
hero using the existing portrait, about copy, experience rows, toolkit cards,
and a styled contact form. Corrected GitHub links, section anchors, copyright
year, form labels, and loading/success/error feedback. Preserved the existing
contact API and career information. No new dependencies or AWS resources.

Local production build and all four routing checks passed. The build reports
non-blocking bundle and component-style size warnings. Browser visual QA and
contact delivery testing are intentionally reserved for the next session.

Primary files: `src/app/components/homepage/homepage.component.{html,scss,ts}`,
`src/styles.scss`, and `src/app/app.config.ts`.

## Next session — bounded follow-ups

1. Review the live design together and do desktop/mobile browser QA, including
   keyboard navigation, anchor links, contrast, and 200% text zoom.
2. Confirm current employment dates and preferred biography. Add real selected
   projects only after Biraj supplies project descriptions/links; do not invent.
3. Verify the contact API end to end with an explicitly authorized test message.
   The current form remains wired to the existing endpoint; delivery is unverified.
4. Optional performance pass: inspect Bootstrap/animate.css and unused packages
   before removing anything. The existing bundle exceeds its 500 kB warning budget.

## Build and publish

Repo: https://github.com/tbiraj8/birajtiwari.com
Local: /Users/birajtiwari/birajtiwari.com
Live: https://www.birajtiwari.com
Use Node 22 (`.nvmrc`), `npm ci`, `npm run build -- --configuration production`.
Routing checks: `node --test scripts/cloudfront.test.mjs`.
Push to `main` automatically deploys through GitHub Actions using OIDC. Check the
run completes successfully. Do not replace the Angular app or switch hosting.
AWS details and recovery instructions are in README.md. No credentials in files.

Suggested next prompt: "Continue the portfolio redesign from CONTINUE-HERE.md.
Start with browser QA, then help me choose real projects to feature."
