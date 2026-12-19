# CurateDS

CurateDS is a personal collection catalog. Organize items with custom fields, tags, locations, images and saved views. Explore collection activity in Insights and arrange a private showcase. Public editions require an explicit publishing rollout.

## Repository

| Path | Contents |
| --- | --- |
| `apps/web` | Next.js web app, deployment image, Vitest and Playwright suites |
| `apps/api` | ASP.NET Core API and service configuration |
| `packages/domain`, `packages/application`, `packages/infrastructure` | Catalog model, use cases, EF Core/PostgreSQL and object storage |
| `tests` | .NET domain, application, infrastructure and API tests |
| `tools/local-storage` | Optional local MinIO environment |

Start with the [architecture review](docs/architecture.md) for service boundaries and known gaps, or the [web guide](apps/web/README.md) for routes, Auth0 and contract generation.

## Run locally

Use Node 24.15 or newer within Node 24, the .NET SDK selected by `global.json`, and Docker Desktop.

```sh
npm ci --ignore-scripts
npm run setup:local --workspace @curateds/web
```

Fill in the Regular Web Application settings in `apps/web/.env.local`. When updating an existing checkout, move your ignored `apps/web-v2/.env.local` into the new workspace first. If `apps/web/.env.local` already exists, reconcile the settings locally and keep the correct cookie secret. The setup command preserves existing files.

Run `docker compose up --build` to start the web on port 3000, the API on 8080, PostgreSQL on 5432 and Seq on 8081. For a standalone web dev server, use `npm run dev:web` on port 3001. Register the callback and logout origins for the mode you use. [Local media storage](tools/local-storage/README.md)

## Verify

```sh
dotnet test CurateDS.sln
npm run test:web
npm run build:web
npm run test:e2e
```

`npm run verify` runs the backend tests, web build and unit tests. Install Chromium with `npx playwright install chromium` before the first local browser run. CI runs the desktop and mobile browser suite against the exact web deployment image and uploads traces on failure. The required PR checks are `backend` and `frontend`.

For a CI-like local run after installation, use `npm run preflight` with Docker and Playwright Chromium. For partial feedback without Docker, use `npm run preflight:quick`. See [verification details](docs/engineering/definition-of-done.md#local-preflight) and [independent review](docs/engineering/independent-review.md).

## Operational review

Run `npm run ops:review` with an authenticated GitHub CLI to compare the last two weeks of CI and smoke evidence and inspect the current work queue. The [operations runbook](docs/operations.md) covers Railway and Seq triage, weekly review and follow-up. Run `npm run test:operations` for offline checks.

## Production releases

Follow the [release process](docs/release-process.md) for owner-authorized preparation, beta verification, promotion by merge commit and publication of reviewed notes. Run `npm run test:release` for offline regression coverage. No release or deployment is started by the tests.

## Deploy and check

Railway deploys beta from `develop` and production from `main`. Each environment uses its existing web service and API. Build the web from repository-root context with `apps/web/Dockerfile` and `/apps/web/railway.toml`. The API uses `apps/api/Dockerfile`. Web watch paths cover `/apps/web/**`, `/package.json`, `/package-lock.json` and Railway configuration. Both services expose `/health`.

Configure the web with `APP_BASE_URL`, `API_BASE_URL`, `AUTH0_DOMAIN`, `AUTH0_CLIENT_ID`, `AUTH0_CLIENT_SECRET`, `AUTH0_SECRET` and `AUTH0_AUDIENCE`. Use the exact web origin for each environment and register its `/auth/callback` and logout origin in Auth0. The API takes `Auth0__Domain`, `Auth0__Audience`, `ConnectionStrings__CatalogDb`, `Cors__AllowedOrigins__0` and optional `Serilog__SeqUrl`. Keep private media and publication settings aligned with the [publication acceptance checklist](docs/publication-acceptance.md).

The **Deployment smoke** workflow runs after Railway reports a successful beta or production deployment. It uses Railway’s service statuses to check the event’s full SHA against each deployed service’s live `/health` header before and after the read-only suite. The summary records the origin, GitHub deployment ID and SHA comparisons. Railway can post several success events for one deployment. The workflow queues them and reuses the result of a completed live smoke step for the same GitHub deployment, uninterrupted attempt and Railway service deployment IDs. A duplicate summary links to the original run and preserves its outcome. A fresh attempt or service deployment gets a new check even when the SHA is unchanged. If an earlier smoke result cannot be confirmed, the suite runs. A confirmed superseded notification can still skip the suite. Use manual dispatch or explicitly rerun a failed workflow to retry.

Production allows up to six initial readiness attempts, five seconds apart, for transient network errors, HTTP 502/503/504 or a previously deployed SHA. A persistent mismatch fails. Functional assertions and the final SHA comparison run once. Diagnostics include the failed check and safe transport or HTTP details.

To recheck production manually, select **production**, choose **web**, **api** or **both**, and enter the full deployed SHA in Actions, or run `gh workflow run beta-smoke.yml --ref main -f target=production -f expected_commit=FULL_GIT_SHA`. Manual dispatch defaults to beta and web. For an API-only or combined check, add `-f services=api` or `-f services=both` and supply the SHA.

You can also run the checker against a known deployment.

```sh
node apps/web/scripts/check-deployment.mjs --origin https://YOUR-WEB-ORIGIN --expected-commit FULL_GIT_SHA
```

Before contributing, read the [working agreement](AGENTS.md), [issue workflow](docs/engineering/agent-workflow.md) and [definition of done](docs/engineering/definition-of-done.md).
