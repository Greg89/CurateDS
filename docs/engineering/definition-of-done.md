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

## After merge

Record beta verification separately from production verification in the [issue workflow](agent-workflow.md). Frontend CI runs Playwright against the deployment image with fixtures. Real session renewal, owner media access and publication privacy need separate authorized acceptance when affected.
