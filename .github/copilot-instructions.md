# CurateDS project guidelines

Follow the [working agreement](../AGENTS.md), [issue workflow](../docs/engineering/agent-workflow.md) and [definition of done](../docs/engineering/definition-of-done.md). Check approved scope before implementation. Link the issue, map criteria to evidence and leave the draft PR for [independent review](../docs/engineering/independent-review.md) and owner merge.

Read the [architecture](../docs/architecture.md) and, for Next.js, the [web instructions](../apps/web/AGENTS.md). Write a failing regression test before changing behavior. Keep domain rules in domain tests, use cases in application tests, HTTP contracts in API integration tests and persistence or storage behavior in infrastructure tests. Web component and browser tests live alongside the app.
