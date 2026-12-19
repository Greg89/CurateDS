# Production release process

Railway tracks `develop` for beta and `main` for production. The owner authorizes release preparation, reviews the promotion and merges it. Publishing GitHub Release notes is a separate owner action. None of these commands deploy directly or change Railway settings.

## 1. Freeze and prepare the source

Obtain release authorization and an issue number. Freeze feature merges and environment changes until promotion or cancellation. Review the [working agreement](../AGENTS.md) and use an isolated checkout with Node 24, full Git history and an authenticated GitHub CLI. Verify `gh api user`, `gh repo view` and the remote for `Greg89/CurateDS`.

On a clean feature branch from freshly fetched `origin/develop`, choose a new version and run the following commands, substituting the approved version.

```sh
git fetch origin main develop --tags
npm run release:source -- v1.2.3
```

The command prints the first-parent PR and commit inventory and creates `releases/v1.2.3.json` without overwriting files. Use the inventory and actual diff to complete the source. Everything in this public repository is visible. Never put private information in any field.

| Field | What to review |
| --- | --- |
| `version`, `base`, `revision` | New version, production base SHA and frozen develop SHA before adding the source. |
| `summary`, `changes` | Public release copy. List only features actually available to users. |
| `migrations`, `configuration` | Schema effects, startup migrations, flags and settings by name. Record “None” when applicable. |
| `acceptance` | Linked issues, beta evidence, owner workflows, failure cases and outstanding checks. |
| `rollback` | Recovery decision, responsible owner and exact steps. Confirm backup and restore options for data changes. |

Replace all TODOs. Submit the source through the normal feature PR and independent review into `develop`. Only the owner merges. Leave previous release files unchanged. The final candidate must differ from the frozen revision only under `releases/`. For an intervening application change, reassess the inventory, update the revision and release copy through another reviewed feature PR, then repeat verification. If production moves, recheck the entire comparison and refresh the base too.

## 2. Open the promotion draft

After the source lands, use the owner-authorized CLI account from a trusted checkout of the updated tooling.

```sh
git fetch origin main develop --tags
npm run release:prepare
```

This creates a draft `develop` → `main` PR or refreshes the title and body of an existing marked release draft. It refuses ready or unrelated PRs. The generated body is replaced on refresh. Keep review evidence in PR comments. Edit release copy in the versioned source through a reviewed PR, then refresh. Using the CLI account allows normal pull request CI to start. No bot pushes to protected branches are needed.

## 3. Verify the candidate and approve

Check the live base and head against the draft and request [independent review](engineering/independent-review.md). Require successful **backend**, **frontend** and **Ready for production review** on the same current candidate. A missing or skipped readiness job never counts. The job is restricted to same-repository promotions. It checks the release source, unused tag and equality of the proposed merge tree and beta candidate, then runs the [read-only deployment suite](../README.md#deploy-and-check) on beta.

Both service health headers are pinned before and after smoke. A service still serving an ancestor can qualify only when all its tracked build inputs match. Maintain the input lists in `tools/release.mjs` when Docker or Railway inputs change. Identical tracked inputs cannot prove external configuration or data parity. Review environment differences and record any required real-account, media and [publication acceptance](publication-acceptance.md) separately.

If Railway is still deploying, wait for it to settle, inspect failures and rerun the failed job for the unchanged candidate. If either branch moves, refresh the draft, repeat affected reviews and require fresh CI. Check for unresolved discussions and any later failed deployment. The owner reviews the complete diff, notes and recovery plan, marks the draft ready and selects **Create a merge commit**. Squash and rebase lose the required parents. Never enable auto-merge. Readiness is an owner gate until separately enforced by repository settings.

## 4. Verify production and publish

After the owner merges, wait for push CI on the exact `main` merge and check the corresponding Railway deployment results. Resolve any incident before publishing. With separate authorization, the owner runs **Publish Release Notes** from `main` in Actions. This workflow becomes available when it reaches the default branch. For the first rollout the promotion readiness job runs from the proposed merge, so it can verify the tooling itself.

The manual workflow verifies the current production head, merged PR and ordered parents, exact reviewed tree, source and tag, live production smoke, latest matching promotion CI with its PR and base-specific readiness step, and production push CI. It creates a GitHub Release at that merge with only the public summary and bullets. It never rewrites an existing tag. Check the tag target, notes and live behavior, record evidence on the issues and lift the freeze. Publishing does not send an in-app announcement.

## Recovery

Before merge, leave a blocked promotion in draft. To cancel, close the promotion and remove an abandoned source through a reviewed feature PR before preparing another version. After merge, withhold publication on any mismatch. For an application regression prepare an owner-approved revert or compatible forward fix through beta. Preserve migrated data and coordinate recovery before changing schemas. For a transient publication failure verify that the same merge is current and inspect existing tags and releases before retrying. Never move a published tag to another revision.
