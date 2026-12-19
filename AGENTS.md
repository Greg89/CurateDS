# CurateDS working agreement

## Before implementation

1. Read [the architecture](docs/architecture.md) and the affected code. For web work follow [the web instructions](apps/web/AGENTS.md). Consult [historical handoffs](docs/history/refactor/README.md) for earlier decisions.
2. Agree on the outcome, scope, exclusions, acceptance criteria, risks, verification and rollback. An explicit implementation request with clear scope counts as owner approval. Research, a proposal or an issue alone does not. Pause affected work for a decision if scope or risk materially changes.
3. Use the [issue workflow](docs/engineering/agent-workflow.md) and record durable decisions in a [specification](docs/specs/README.md) when needed. Verify the active account, `Greg89/CurateDS` remote, branch and working tree before writing. Start from current `origin/develop` on a clean `feature/<issue>-<short-description>` branch, preferably in a dedicated worktree. For local-only work use `feature/<short-description>` until an issue exists.
4. Preserve unrelated work, including generated changes. Keep each commit focused. Leave completed work alone unless new evidence reveals a defect. Never publish credentials, private media, personal data or raw private logs.

## From approval to review

- For approved implementation work, agents may maintain the linked issue, implement, test, document, commit, push the task branch and open or update a draft PR into `develop`. Follow narrower owner instructions, including local-only requests. Use conventional commit and PR titles.
- Write a failing regression test before changing behavior. Run the smallest relevant check first, then follow the [definition of done](docs/engineering/definition-of-done.md). Use `npm run preflight` for full local verification. Label `npm run preflight:quick` as partial. Keep documentation and acceptance evidence current.
- Check the PR base and latest pushed SHA. Watch both `backend` and `frontend` to completion. Inspect failures, fix attributable problems and watch the replacement run. Leave blocked PRs in draft and report missing, skipped, cancelled or unrelated failures explicitly.
- Request independent review of the current diff against the approved scope. Request a separate read-only agent review using the [reviewer brief](docs/engineering/independent-review.md). If unavailable, request independent human review. Record the revision, outcome and unresolved findings. Repeat review after material changes. Never self-approve.
- Hand back the issue and PR links, current SHA, summary, local and hosted results, review status and outstanding acceptance checks.

## Operational feedback

Follow the [operations runbook](docs/operations.md). Start read-only. Identify the service, environment, UTC window and deployed revision. Separate observations from hypotheses and preserve evidence of retries and gaps. Search for prior incidents before proposing a fix. Record recovery evidence, outstanding risks and the next measurement on the linked issue. Operational findings do not authorize changes.

## Owner authority

Follow the [production release process](docs/release-process.md) for separately authorized releases. Respect the freeze and require the current promotion's successful `Ready for production review` job alongside both CI jobs. A skipped job never establishes readiness.

Only the owner merges into `develop` or promotes `develop` to `main`. Never push directly to either, rewrite shared history, bypass protections or enable auto-merge. Elevated-risk work requires explicit owner approval of the current diff before merging to beta. Production release preparation, deployment actions, secrets changes and live data mutations each need separate authorization. This agreement grants no merge authority and changes no GitHub settings.
