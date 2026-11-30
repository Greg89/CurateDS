# CurateDS project guidelines

Follow the [repository workflow](../AGENTS.md) for branches, tests, draft PRs and required CI checks. Follow the [web instructions](../apps/web/AGENTS.md) when editing the Next.js app.

Write a failing regression test before changing behavior. Place domain rules and application services in their respective .NET suites. Use API integration tests for the HTTP contract and infrastructure tests for relational or storage behavior. Web component tests and deployment-image browser tests live alongside the app. [Architecture and test boundaries](../docs/architecture.md)
