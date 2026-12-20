# CurateDS architecture

CurateDS has two deployable applications. A collection request travels from the browser to Next.js, then to the ASP.NET Core API and PostgreSQL. Media bytes live in S3-compatible storage. A scale or ownership requirement would justify another service; the current workflows fit these two.

| Boundary | Responsibility |
| --- | --- |
| `apps/web` | Next.js App Router renders the workspace and public showcase pages. TanStack Query manages browser server state. The collection URL selects the active collection. |
| Web session | Auth0 issues the identity. Next.js holds the encrypted HTTP-only session, obtains API access tokens server-side, checks the origin on authenticated writes and validates upstream responses with Zod. |
| `apps/api` | ASP.NET Core validates bearer tokens, maps endpoints to use cases and configures persistence, object storage and logging. Anonymous showcase routes expose reviewed editions separately from owner routes. |
| `packages/domain` and `packages/application` | Domain objects express catalog rules. Use cases enforce ownership, validate operations and define repository, storage and transaction interfaces. |
| `packages/infrastructure` | EF Core/Npgsql persist catalog state and apply migrations. The S3 adapter handles media. Publication code coordinates snapshots, private derivatives and cleanup. |

### Changing an API contract

The web workspace checks in an OpenAPI subset and its generated TypeScript types. API integration tests compare the selected methods and referenced schemas with the running API. Frontend CI regenerates the types and checks the diff. For a contract change, regenerate from the development API and update the relevant runtime schemas and fixtures in the same PR. The deployment-image browser tests use a fixture API, so this contract check covers a boundary those tests cannot exercise. [Generation commands](../apps/web/README.md#api-contract-generation)

### OpenAPI XML comments

The API and its integration tests use the runtime OpenAPI package. When neither project documentation nor additional XML files supply comments, the package's source generator emits an empty comment cache. The `SkipUnusedOpenApiXmlGenerator` target in `Directory.Build.props` skips that generator for these two projects in this case. The API still registers OpenAPI and its publication schema transformer. Supplying an XML additional file or enabling `GenerateDocumentationFile` retains the generator. Enabling documentation across the whole solution also requires addressing missing public XML comments under warnings-as-errors.

When upgrading the package, inspect both projects with a fresh output folder, for example `dotnet build CurateDS.sln --no-incremental -p:EmitCompilerGeneratedFiles=true -p:CompilerGeneratedFilesOutputPath=obj/openapi-check`. Check for `OpenApiXmlCommentSupport.generated.cs` in each project's output. Compare the full development `/openapi/v1.json` document with the previous build and run `CollectionOpenApiTests`. The checked-in web snapshot covers only a subset.

### Decisions before new feature work

- **Keep the API authoritative.** New collection behavior belongs in an application use case. The web can validate input for immediate feedback and translate API responses for display. The existing separation also lets an owner session and an anonymous visitor exercise different access rules.
- **Keep owner media private.** The API returns scoped content paths. Startup can explicitly remove the dedicated bucket's policy when private enforcement is enabled. Existing external policies and object ACLs need separate verification. Before enabling public sharing, verify a known original is denied anonymously and rehearse publishing and revoking a disposable edition through the deployed edge. [Publication acceptance](publication-acceptance.md)
- **Decide which management workflows to restore.** The API supports collection ZIP export and deletion, account-wide tag and location management, and collection item-type management. The production web offers selection of existing values but lacks these management screens. A fresh account cannot populate these choices through the web. Existing migrations, stored filters and bookmark redirects remain part of the compatibility contract.
- **Verify the services Railway deployed.** Both beta and production run the read-only smoke suite after a successful environment deployment. The workflow reads Railway’s per-service commit statuses on the event SHA. Each deployed service must return that SHA in `X-CurateDS-Commit` on its own `/health` endpoint before and after the suite. A web-only release checks the web revision, an API-only release checks the API revision, and a combined release checks both. A service explicitly skipped by watch paths may continue to serve an older revision. For an isolated redeploy, both services must have earlier successful or skipped Railway records on the same SHA. Only a unique deployment with a fresh pending and success pair for one instance and no competing service activity can omit a fresh peer status. Missing or ambiguous evidence fails the run. Each executed suite checks web readiness, API connectivity and anonymous route behavior. Duplicate success notifications reuse the recorded live step for that deployment attempt. Redeploying the same commit starts a fresh check.
- **Verify owner workflows separately.** Deployment-image browser tests use fixtures. Real-account media upload/read and session renewal require hosted acceptance.
- **Revisit migration execution before scaling the API.** The API applies EF migrations during startup. Use additive changes compatible with the previous release and test on PostgreSQL. Before destructive schema changes or independently scaled releases, provide a rehearsed backup/restore and a separate migration execution step.

### Where to work

Use `apps/web/tests` for web unit and component tests and `apps/web/e2e` for desktop and mobile Playwright. The root `tests` directory contains the four .NET suites. Local relational integration tests use SQLite by default. CI additionally runs provider-specific cases against PostgreSQL.

For the original product decisions and implementation chronology, see the [historical handoffs](history/refactor/README.md).
