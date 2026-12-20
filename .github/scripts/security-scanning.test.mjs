import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { load } from "js-yaml";

function scanWorkflow(name) {
  const workflow = load(readFileSync(new URL(`../workflows/${name}.yml`, import.meta.url), "utf8"));
  assert.deepEqual(Object.keys(workflow.on).sort(), ["pull_request", "push", "schedule"]);
  for (const event of ["pull_request", "push"]) {
    assert.deepEqual(workflow.on[event], { branches: ["main", "develop"] });
  }
  assert.ok(workflow.on.schedule[0].cron);
  assert.deepEqual(workflow.permissions, {});
  for (const job of Object.values(workflow.jobs)) {
    assert.deepEqual(job.permissions, { contents: "read", actions: "read", "security-events": "write" });
    for (const step of job.steps) {
      if (step.uses) assert.match(step.uses, /@[a-f0-9]{40}$/);
      assert.doesNotMatch(step.run ?? "", /docker (login|push)|--push/);
      assert.equal(step["continue-on-error"], undefined);
    }
    assert.equal(job.steps[0].with["persist-credentials"], false);
  }
  return workflow.jobs;
}

test("CodeQL preserves both language categories and builds the solution under tracing", () => {
  const { analyze } = scanWorkflow("codeql");
  assert.deepEqual(analyze.strategy.matrix.include, [
    { language: "csharp", "build-mode": "manual" },
    { language: "javascript-typescript", "build-mode": "none" },
  ]);
  const { steps } = analyze;
  const init = steps.findIndex(step => step.uses?.startsWith("github/codeql-action/init@"));
  const build = steps.findIndex(step => step.run?.includes("dotnet build CurateDS.sln"));
  assert.ok(init >= 0 && build > init && build < steps.length - 1);
  assert.equal(steps[init].with.queries, "security-and-quality");
  assert.equal(steps[init].with["build-mode"], "${{ matrix.build-mode }}");
  assert.match(steps.at(-1).uses, /^github\/codeql-action\/analyze@/);
  assert.equal(steps.at(-1).with.category, "/language:${{ matrix.language }}");
});

test("Trivy uploads both runtime image reports before enforcing the fixable severity gate", () => {
  const jobs = scanWorkflow("docker");
  for (const service of ["api", "web"]) {
    const job = jobs[`build-${service}`];
    assert.equal(job.env.SERVICE, service);
    const { steps } = job;
    const upload = steps.findIndex(step => step.uses?.startsWith("github/codeql-action/upload-sarif@"));
    assert.ok(upload > 0);
    assert.equal(steps[upload].with.category, "trivy-${{ env.SERVICE }}");
    assert.match(steps[upload - 1].run, /--format sarif/);
    assert.match(steps[upload + 1].run, /--severity HIGH,CRITICAL --ignore-unfixed --exit-code 1/);
  }
});
