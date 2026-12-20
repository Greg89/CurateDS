# Operational feedback and improvement

Investigate failures when discovered. Use the weekly review to find missed follow-ups and recurring causes. The report reads GitHub metadata. It cannot establish current uptime, user impact or the safety of a production change.

## Weekly review

Run `npm run ops:review` from a trusted checkout with Node 24 and GitHub CLI authenticated for `Greg89/CurateDS`. The [Operational review workflow](../.github/workflows/operations.yml) requests a Monday 14:17 UTC run on the default branch. After promotion to `main`, run it manually in Actions and verify the summary and first scheduled execution. The workflow uses read-only repository permissions and needs no Railway or Seq credentials. It never creates issues, dispatches checks or remediates failures.

1. Check the timestamp and data coverage. Two adjacent seven-day UTC windows include the start and exclude the end. Compare failures with decided runs (passes plus failures). Excluded and pending runs have separate columns. A zero denominator means no comparison. The latest attempt is counted once, so open rerun links to see earlier failures. A failed collection needs investigation before using the report.
2. Review production impact first, then beta, release publication and CI. The report counts workflow outcomes, not individual test cases. Smoke success requires an executed live step. Duplicate notifications, inactive attempts and a green job with a skipped live step cannot demonstrate recovery. Check the service and deployment ID in the linked run. Watch-path skips and redeployments can give different service revisions on the same branch. For an isolated redeploy, check the Railway pending and success URLs for the same instance, the earlier push records for both services and the absence of overlapping attempts. If classification fails, verify both live revisions and run Deployment smoke manually with the specific service, environment and full expected SHA. Record both outcomes.
3. Review open dependency PRs and check [Dependabot alerts](https://github.com/Greg89/CurateDS/security/dependabot) privately. Verify the resolved version in the relevant lockfile or restored graph, all affected installations, branch and alert state. Record what remains after a merge. No open PRs does not imply no alerts.
4. Triage open bugs, technical debt and owner decisions. Counts overlap. Search closed issues as well as open ones before creating a follow-up. One repeated workflow failure can have several causes. Group by symptom and confirmed cause before counting recurrences.
5. Run `npm run test:operations` after changing commands, workflows or guides. CI checks relative file targets and documented npm scripts in the main operating guides. Manually verify headings, examples, environment names, watch paths and actual GitHub settings when they change.

## Code scanning

[CodeQL](../.github/workflows/codeql.yml) and [Trivy](../.github/workflows/docker.yml) run on pushes and pull requests targeting `develop` and `main`, plus Mondays at 08:00 UTC on the default branch. Check the first scheduled run after promotion. The weekly operations report does not establish scanner coverage.

In [code scanning](https://github.com/Greg89/CurateDS/security/code-scanning), check the analysis time, ref, analyzed commit and errors for all four categories. Expect `/language:csharp` and `/language:javascript-typescript` for source, plus `trivy-api` and `trivy-web` for the final Docker stages. Compare PR results against the merge ref, then verify the actual push SHA after merge. Missing categories, failed uploads and stale default-branch results leave coverage unverified. A PR scan cannot establish the current production image digest.

Trivy uploads vulnerability results before failing on fixable high or critical findings. Inspect the failed step to distinguish scanner errors from findings. The scanner reads only an image archive and a job-local cache. No repository ignore files are applied. Any future exception needs a separate reviewed policy change. Do not publish raw findings or dismiss alerts to clear a check. Group remediation privately and verify fresh results on the affected ref. Revert faulty workflow changes through a reviewed PR and record any resulting coverage gap.

## Investigate a failure

For suspected private media exposure, data loss or widespread production failure, pause affected promotion work and escalate privately to the owner immediately. Preserve evidence without copying raw logs into GitHub. For a narrower regression, identify impact and the last known good revision before proposing a change.

- **GitHub** — Open the failing run and inspect the failed step, previous attempts, exact SHA and environment. For CI compare the same test locally with [preflight](engineering/definition-of-done.md). For a deployment compare Railway service statuses with the [smoke summary](../README.md#deploy-and-check). A failed Railway deployment may never run a live smoke step.
- **Railway** — Start with an authenticated read-only connector or CLI. Use a shared browser tab when the owner needs to follow along or sign in. Confirm project, environment, web or API service, active deployment, revision, replicas and UTC window. Distinguish failed builds, pending rollouts, startup failures, network errors and watch-path skips. Check each service's `/health` revision header `X-CurateDS-Commit` against the intended deployment. A project-wide cost figure cannot establish environment spend. Distinguish actual usage, projections and missing metrics.
- **Seq** — When configured, use the API request completion events for application symptoms. Set the environment and time range first. For a single request use the API response's `X-Correlation-ID` privately. Start with the queries below. A request may fail before the application logger starts. Check Railway logs for those failures.

```text
Service = 'catalog-api' and CorrelationId = 'replace-with-correlation-id'
Service = 'catalog-api' and StatusCode >= 500
Service = 'catalog-api' and Elapsed > 2000
```

The last query selects request completions over two seconds as an investigation aid. It is not a service objective. Avoid sharing request paths, identifiers, headers or log payloads. If Seq is unavailable, record the gap.

## Recover and learn

Use the [operational follow-up form](../.github/ISSUE_TEMPLATE/operations.yml) for public-safe incidents. Keep sensitive details in the owner's private channel. Link an existing issue for the same cause. Record the symptom, affected environment, UTC interval, revisions, safe evidence links, unknowns and owner. Use `needs decision` for an unresolved decision and `risk: elevated` for sensitive changes under the [working agreement](../AGENTS.md).

Propose the smallest reversible fix and a regression test. Obtain approval before changes. Deployment, restart, rollback, configuration, live data and secret changes require separate authorization. Follow the [release process](release-process.md) during a freeze. Verify the affected behavior on the intended revision and environment, including owner-specific acceptance where needed. Record failed attempts, recovery evidence and remaining risks before closure. A passing local fixture cannot close a hosted incident.

At the first review each month compare repeated causes, reruns, time from first observed failure to verified recovery and overdue follow-ups. Use the same environment and observation window. Record sample size and gaps. Pick one improvement with an owner and a review date. Use the [technical debt form](../.github/ISSUE_TEMPLATE/technical-debt.yml) for separate preventive work and link the incident. At the next review measure the same outcome, then retain, revise or retire the change.

Example follow-up record for a recurring CI failure:

| Field | Example |
| --- | --- |
| Baseline | Two confirmed fixture cleanup failures in 12 browser runs over seven days |
| Action | Add a failing cleanup test and verify the fallback in a disposable checkout |
| Acceptance | No repeat of that cause over the next 12 comparable runs |
| Review | Assign the issue owner, record the next review date and link the observed runs |
