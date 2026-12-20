# Definition of done

## Before requesting an owner merge

- The diff meets the approved criteria and excludes unrelated changes. Documentation reflects any changed setup, behavior, decisions or operating procedures.
- Each behavior change has a regression test that failed before the fix and passes now. Each criterion has evidence. Identify pending hosted acceptance separately.
- Applicable local checks pass. Explain omissions and distinguish unavailable checks from failures.
- Both required GitHub jobs pass on the current candidate. Independent review covers the latest material diff, findings are resolved and elevated changes have explicit owner approval of that revision.

## Choose verification by change

Start with the narrowest affected test. Run commands from the repository root.

| Change | Local evidence |
| --- | --- |
| Documentation or intake forms | Check links, parse YAML, verify labels and walk through a sample issue and PR. |
| Web | Run `npm run typecheck --workspace @curateds/web`, `npm run test:web` and `npm run build:web`. For browser changes run `npm run test:e2e` after the build. |
| Backend | Run `dotnet test CurateDS.sln`. SQLite covers local relational tests. Check provider-specific behavior against PostgreSQL in CI. |
| API contract | Follow [contract generation](../../apps/web/README.md#api-contract-generation). Review generated types, runtime schemas and fixtures alongside API integration tests. |
| Cross-cutting behavior | Run `npm run verify` for backend tests, web build and web unit tests. Add applicable type, contract and browser checks. |

Confirm the base and head with `gh pr view <PR> --json baseRefName,headRefOid`. Watch `gh pr checks <PR> --watch` and verify both `backend` and `frontend` after every push. Inspect failed logs and report any access or infrastructure blockers. Missing, stale, skipped and cancelled jobs do not satisfy the gate.

## Local preflight

After `npm ci --ignore-scripts`, run `npm run preflight` in an isolated checkout with Docker running and Playwright Chromium installed. Reserve loopback ports 3101 and 3102 for the browser fixture. Stop at the first failure and record any checks that did not run.

- Full preflight runs the solution against a disposable PostgreSQL 17 server on a dynamic loopback port. Only the test process receives its connection. It then runs the shared web checks, builds a uniquely tagged web deployment image and runs fixture-backed Playwright against it.
- `npm run preflight:quick` uses SQLite and skips the deployment image and browser suite. It provides partial feedback. Both modes ignore inherited test database, media opt-in and browser overrides.
- `npm run check:web` runs the runner and smoke tests, the Next.js production build with type checking, web tests and a read-only comparison of generated contracts. CI uses this same command. The existing `npm run verify` remains available for cross-cutting work.

Full preflight cleans up its PostgreSQL container and image tag on normal completion and test failure. After a forced interruption inspect Docker for that run's `curateds-preflight-` resources before retrying. Check the working tree for Next.js generated changes. Preserve unrelated edits.

Record preflight mode, revision, results and omissions in the [review handoff](independent-review.md). Hosted CI remains required. Review weekly Dependabot version updates into `develop` with the same evidence. Check framework compatibility and pinned runtime versions before accepting major upgrades. Handle urgent security alerts separately.

### Web Docker updates

Dependabot checks `/apps/web` weekly against `develop`. Its [major-version filter](https://docs.github.com/en/code-security/reference/supply-chain-security/dependabot-options-reference#ignore) applies only to routine updates of the `node` image. The web job allows one open PR. The API and local storage share a separate two-PR limit. Security updates use the default branch and remain outside this rule.

Both web stages use the floating `node:24-alpine` tag. New Node 24 builds can arrive without a Dockerfile diff. Use a fresh base image when verifying a fix. For a planned major upgrade, review the web engine range, both Docker stages and the Node versions in Actions together. Check the actual Node version in each stage against the engine range and run full preflight before merging.

After the configuration reaches `main`, check the next Dependabot runs for all three Docker paths. Confirm that a routine Node 25 proposal like #351 is filtered and that the API and local storage still receive updates.

## After merge

Record beta verification separately from production verification in the [issue workflow](agent-workflow.md). Frontend CI runs Playwright against the deployment image with fixtures. Real session renewal, owner media access and publication privacy need separate authorized acceptance when affected.
