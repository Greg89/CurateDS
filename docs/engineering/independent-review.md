# Independent review

Use this procedure for the [issue workflow](agent-workflow.md). The author owns fixes. A separate reviewer evaluates the change. The owner decides whether to merge.

## Author handoff

1. Fetch the current base. Record `git rev-parse origin/develop HEAD` and compare with `gh pr view <PR> --json baseRefName,baseRefOid,headRefOid`. Resolve mismatches before presenting evidence. For an authorized promotion use `main` as the base.
2. Provide the reviewer with the approved issue, specification if any, base and head SHAs, exclusions, test results and pending acceptance. Use a separate read-only agent with the prompt below. If unavailable, request independent human review and keep review pending.
3. Keep the PR in draft while investigating findings. Fix in-scope defects with a regression test, report scope changes to the owner and record each disposition. Repeat review on the updated diff. If the base advances, check the new comparison and repeat affected checks before claiming readiness.

## Reviewer brief

> Independently inspect the approved scope and `git diff <base>...<head>`. Read the relevant implementation, tests and callers. Do not edit, publish, approve or merge. Identify concrete regressions and missing evidence. Check ownership and anonymous access, contract compatibility, data and media recovery, workflow permissions and test isolation where relevant. For each finding give severity, file and line, reproduction or failure scenario, and the smallest verification that would catch it. Report the base and head, checks performed, unverified areas and whether any blockers remain. If none, say so explicitly.

## Evidence on the PR

Record the reviewer, base, head, outcome, findings and resolution or deferral. Distinguish code inspection from checks the reviewer actually ran. A reviewer report is advisory. Never submit a GitHub approval on behalf of a reviewer. Pending review, unresolved blockers and stale evidence prevent a readiness claim.

Watch both required jobs for the latest candidate. Link the CI run, report local omissions and separate beta acceptance from production readiness. Require explicit owner approval of the current diff for elevated risk. The [working agreement](../../AGENTS.md) reserves all merges for the owner.
