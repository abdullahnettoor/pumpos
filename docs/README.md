# Documentation map

Use these sources in this order when they disagree:

1. [`../AGENTS.md`](../AGENTS.md) — hard engineering, domain, security, and
   operational rules.
2. [`../GLOSSARY.md`](../GLOSSARY.md) — canonical domain language.
3. [`adr/`](adr/) — accepted decisions and amendments.
4. Current code, schema, and configuration — implementation truth. The database
   source is `packages/db/src/schema.ts` plus `packages/db/migrations/`.
5. [`v2/`](v2/) — maintained engineering patterns; verify details against the
   implementation because some pages are still being refreshed.

## Reference material

- [`USER-FLOW.md`](USER-FLOW.md) — operator walkthrough; verify screen labels and
  screenshots against the current application before using it as a test script.
- [`mobile-revamp-decisions.md`](mobile-revamp-decisions.md) — product decisions
  and current defaults from the mobile revamp (#388), with where to change each.
- The root [`DESIGN.md`](../DESIGN.md) — the design source of truth: tokens,
  rules and page patterns. The old long-form spec is archived at
  [`archive/PUMP-ERP-DESIGN-SYSTEM.md`](archive/PUMP-ERP-DESIGN-SYSTEM.md).
- [`DATA-CACHING.md`](DATA-CACHING.md) — current client caching practice.
- [`roadmap/`](roadmap/) — phase plans and design context. GitHub Issues track
  active task status; roadmap status notes are snapshots, not live state.
- [`research/`](research/) — dated market and compliance research, not product
  requirements.
- [`release-notes/`](release-notes/) — shipped release summaries.
- [`archive/initial-v1/`](archive/initial-v1/) — superseded original proposals;
  historical traceability only, never implementation guidance.

## Operations

- [`API-HYPERDRIVE-DEPLOYMENT.md`](API-HYPERDRIVE-DEPLOYMENT.md) — local API and
  Hyperdrive setup.
- [`desktop-updates.md`](desktop-updates.md) — desktop updater behavior and
  troubleshooting.
- [`rollback-runbook.md`](rollback-runbook.md) — production rollback decisions.
- [`runbooks/void-open-shift.md`](runbooks/void-open-shift.md) — manually void an
  abandoned open shift with no operational activity.
- Root [`RELEASING.md`](../RELEASING.md) — release and deployment process.
- [`demo-walkthrough.md`](demo-walkthrough.md) — platform-managed demo call flow and prospect sandbox.
