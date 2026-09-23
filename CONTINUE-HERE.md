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
