# From a decision to a release

The [working agreement](../../AGENTS.md) defines authority. This workflow records what the owner approved and what the team verified.

## Intake

Search open and closed issues before creating one. Use the smallest record that explains the work. A bounded fix can live entirely in its issue. Link a [specification](../specs/README.md) for a decision that future contributors will need. Keep private reports and sensitive evidence out of this public repository.

| Label | When to use it |
| --- | --- |
| `enhancement` | A feature changes what a user can do. |
| `bug` | Observed behavior differs from an expected outcome. |
| `technical-debt` | Maintenance improves a measurable engineering outcome. |
| `needs decision` | Record the open question and options. Remove once the owner decides. |
| `risk: elevated` | The owner must explicitly review and approve the current diff before merge. |

Choose one primary type. Add decision and risk labels independently. Labels describe work and never constitute approval. Summarize the owner's decision, exclusions and observable acceptance criteria on the issue before implementation. If publication is restricted, keep that record local until authorized.

## Risk and escalation

Treat scoped, reversible changes as routine unless they affect authentication, authorization, owner isolation, private media, public sharing, security, destructive migrations, deployment infrastructure, CI permissions or agent authority. Mark those changes elevated. Explain what could go wrong, what protects existing users and how to recover. When uncertain, ask the owner before proceeding with the affected change.

For example, changing a gallery caption can be routine. Changing which image a visitor may retrieve requires an owner decision and evidence that anonymous access to originals remains denied. Follow [publication acceptance](../publication-acceptance.md) for the relevant checks.

## Draft and review

1. Use a GitHub connector or authenticated CLI. Verify the target and account before mutations. Open a draft with `gh pr create --draft --base develop --head <branch>` or equivalent. Fill in the [PR template](../../.github/pull_request_template.md) even when supplying the body manually.
2. Reference the issue with `Refs #123` and add the PR link to the issue. GitHub's default branch is `main`. Track beta acceptance separately from production closure.
3. Apply the [definition of done](definition-of-done.md). Use the [independent review procedure](independent-review.md). Ask a reviewer independent of the author to compare the diff with the criteria, challenge test coverage and examine regressions, ownership boundaries and recovery. Record reviewer, SHA, findings and disposition. Resolve discussions or identify blockers. A missing review stays pending.
4. Leave the merge to the owner. After the owner merges, check the matching Railway beta smoke result for deployed services and record scoped acceptance on the issue. If no service deployed, record why. A skipped job alone proves nothing.

## Follow-up

Use the [operational review](../operations.md) for deployment failures, recurring defects and maintenance. Link the original issue and the failed and recovered revisions. Keep the incident open until scoped recovery is verified. Track preventive work separately when its scope requires a new decision.

## Production

Follow the [release process](../release-process.md) and its freeze, candidate checks and separate publication approval. Prepare a draft `develop` → `main` promotion only on owner request. Include issue links, beta evidence, migration and configuration requirements, remaining risks and rollback steps. Only the owner approves and merges the promotion. Verify the corresponding [deployment smoke](../../README.md#deploy-and-check) and record the outcome before closing released work. For non-deploying changes, record the relevant acceptance check instead, such as template availability on the default branch.
