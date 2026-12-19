import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { collect, report, drift } from "./operations.mjs";

const now = Date.parse("2026-12-19T12:00:00Z");
const run = (id, options = {}) => ({
  id, created_at:"2026-12-18T01:00:00Z", path:".github/workflows/ci.yml",
  event:"pull_request", status:"completed", conclusion:"success", run_attempt:1, ...options,
});
const smoke = (id, options) => run(id, {
  path:".github/workflows/beta-smoke.yml", event:"deployment_status",
  display_title:"Smoke check · CurateDS / production", ...options,
});
const live = {name:"Check live deployment (" + "a".repeat(64) + ")", conclusion:"success"};
function render(runs, issues = [], jobs = () => []) {
  return report({runs, issues, jobs, now});
}

test("compares adjacent UTC windows and keeps retries and cancellations visible", () => {
  const text = render([
    run(1,{created_at:"2026-12-05T12:00:00Z",conclusion:"failure"}),
    run(2,{created_at:"2026-12-12T12:00:00Z",conclusion:"failure"}),
    run(3,{run_attempt:2}),run(4,{conclusion:"cancelled"}),
    run(5,{status:"in_progress",conclusion:null}),
    run(6,{created_at:"2026-12-05T11:59:59Z",conclusion:"failure"}),
  ]);
  assert.match(text,/PR CI \| 1 \| 1 \| 1 \| 1 \| 1 \| 1\/1/);
  assert.match(text,/runs\/2\)/);
  assert.doesNotMatch(text,/runs\/6\)/);
});

test("a successful notification with a skipped live step is not smoke evidence", () => {
  const text = render([smoke(10),smoke(11),smoke(12,{conclusion:"skipped"}),smoke(13,{conclusion:"failure"})],
    [], id => [{conclusion:"success",steps:[id===10 ? live : {...live,conclusion:"skipped"}]}]);
  assert.match(text,/Production smoke \| 1 \| 1 \| 2 \| 0 \| 0/);
  assert.match(text,/runs\/13\)/);
  assert.match(text,/runs\/10\)/);
  assert.doesNotMatch(text,/runs\/11\)/);
});

test("unrelated triggers cannot claim a production smoke pass even with a matching step", () => {
  const text = render([smoke(18,{event:"pull_request"})], [],
    () => [{conclusion:"success", steps:[live]}]);
  assert.ok(text.includes("Production smoke | 0 |"));
  assert.ok(text.includes("Unknown smoke | 0 | 0 | 0 | 1"));
  assert.ok(text.includes("runs/18)"));
});

test("manual beta and production events stay separate and missing evidence is visible", () => {
  const text = render([smoke(11,{event:"workflow_dispatch",display_title:"Smoke check · beta"}),
    smoke(12)], [], id => id===11 ? [{conclusion:"success",steps:[{...live,name:"Check beta live deployment"}]}] : []);
  assert.match(text,/Beta smoke \| 1 \|/);
  assert.match(text,/Production smoke \| 0 \| 0 \| 0 \| 1/);
  assert.match(text,/runs\/12\)/);
});

test("queue uses safe numeric links, separates dependencies from bugs and never prints user content", () => {
  const payload = "PRIVATE-MARKER";
  const text = render([run(5,{display_title:payload,head_branch:payload})],[
    {number:7,title:payload,labels:[{name:"bug"},{name:"needs decision"}]},
    {number:8,body:payload,pull_request:{},user:{login:"dependabot[bot]"},labels:[]},
    {number:9,pull_request:{},labels:[{name:"bug"}]},
  ]);
  assert.match(text,/issues\/7/);
  assert.match(text,/pull\/8/);
  assert.doesNotMatch(text,/PRIVATE-MARKER|issues\/9/);
});

test("missing pages and inaccessible sources cannot silently become empty reports", () => {
  assert.throws(()=>collect(() => [{total_count:2,workflow_runs:[run(1)]}],now));
  assert.throws(()=>collect(() => {throw Error("unavailable")},now));
});

test("Railway states are separate from actual smoke and exclude unrelated deployments", () => {
  const deployment = {id:42, creator:{login:"railway-app[bot]"}, environment:"CurateDS / beta",
    sha:"a".repeat(40),created_at:"2026-12-18T01:00:00Z"};
  const data = collect(path => {
    if (path.startsWith("actions/")) return [{total_count:0,workflow_runs:[]}];
    if (path.startsWith("issues?")) return [[]];
    if (path.startsWith("deployments?")) return [[deployment,
      {...deployment,id:43}, {...deployment,id:44,creator:{login:"other"}}]];
    if (path.includes("/42/")) return [[{creator:deployment.creator,state:"failure"}]];
    if (path.includes("/43/")) return [[]];
    throw Error("Unexpected request");
  },now);
  const text = report(data);
  assert.match(text,/Beta deployment 42 · failure/);
  assert.match(text,/Beta deployment 43 · unknown/);
  assert.doesNotMatch(text,/deployment 44/);
  assert.match(text,/Beta smoke \\| 0 \\| 0/);
});

test("documentation drift checks workspace commands and local links", () => {
  const docs = {"README.md":"[missing](docs/missing.md) `npm run removed` `npm run typecheck --workspace @curateds/web`"};
  const findings = drift(docs, {}, {typecheck:"tsc"}, () => false);
  assert.equal(findings.length,2);
});

test("operating guides and commands remain connected", () => {
  assert.deepEqual(drift(), []);
  const workflow = readFileSync(".github/workflows/operations.yml","utf8");
  assert.match(workflow,/schedule:/);
  assert.match(workflow,/workflow_dispatch:/);
  assert.match(workflow,/node tools\/operations.mjs/);
  const smokeWorkflow = readFileSync(".github/workflows/beta-smoke.yml","utf8");
  assert.match(smokeWorkflow,/if: failure\(\)[\s\S]*docs\/operations\.md/);
  assert.doesNotMatch(workflow,/write|pull_request_target|secrets\./);
});
