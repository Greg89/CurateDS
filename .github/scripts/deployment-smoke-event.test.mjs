import assert from "node:assert/strict";
import test from "node:test";
import { deploymentInstances, smokeStepName, previousSmokeRun, supersedingDeployment } from "./deployment-smoke-event.mjs";

const railway = { login: "railway-app[bot]" };
const oldSha = "a".repeat(40);
const newSha = "b".repeat(40);
const deployment = {
  id: 101, sha: oldSha, creator: railway, environment: "CurateDS / beta",
  payload: { environmentId: "beta-id" }, created_at: "2026-11-30T14:53:47Z",
};
const newer = { ...deployment, id: 102, sha: newSha, created_at: "2026-11-30T15:27:08Z" };
const previous = { id: 2, state: "success", creator: railway, created_at: "2026-11-30T14:58:28Z" };
const success = { ...previous, id: 3, created_at: "2026-11-30T15:31:42Z" };
const repeat = { ...previous, id: 40, created_at: "2026-11-30T15:31:46Z" };
const inactive = { ...success, id: 50, state: "inactive", created_at: "2026-11-30T15:31:50Z" };

function classify({ oldStatuses = [repeat, previous], deployments = [newer],
  newStatuses = [inactive, success], live = newSha, target = deployment, services = ["web"] } = {}) {
  const data = new Map([
    [`deployments?sha=${newSha}&${new URLSearchParams({ environment: target.environment })}&per_page=100`, deployments],
    ["deployments/102/statuses?per_page=100", newStatuses],
    ["deployments/103/statuses?per_page=100", [{ ...success, state: "failure" }]],
  ]);
  return supersedingDeployment({ deployment: target, deployment_status: repeat }, {
    services, history: oldStatuses, liveCommit: async service => typeof live === "function" ? live(service) : live,
    api: async (path) => {
      assert.ok(data.has(path), `Unexpected API request: ${path}`);
      return data.get(path);
    },
  });
}

test("late duplicate after a newer successful deployment is explicitly superseded", async () => {
  assert.deepEqual(await classify(), newer);
});
test("a late success sees the live replacement before a same-second inactive marker", async () => {
  const tiedInactive = { ...inactive, created_at: repeat.created_at };
  assert.deepEqual(await classify({ newStatuses: [tiedInactive, success] }), newer);

  // An inactive marker already present at the repeat is a different case.
  const alreadyInactive = { ...tiedInactive, id: repeat.id - 1 };
  assert.equal(await classify({ newStatuses: [alreadyInactive, success] }), undefined);
  assert.equal(await classify({ newStatuses: [{ ...tiedInactive, id: null }, success] }), undefined);
});

test("a replacement success posted after the repeat cannot prove supersession", async () => {
  const laterSuccess = { ...success, created_at: repeat.created_at, id: repeat.id + 1 };
  assert.equal(await classify({ newStatuses: [laterSuccess] }), undefined);
});

test("first success, fresh attempt and unseen status use the strict smoke", async () => {
  for (const oldStatuses of [[repeat], [repeat, { ...previous, state: "in_progress" }, previous], [previous]]) {
    assert.equal(await classify({ oldStatuses }), undefined);
  }
});
test("a rollback serving the event SHA and missing or invalid live SHAs use the strict smoke", async () => {
  for (const live of [oldSha, null, "bad"]) assert.equal(await classify({ live }), undefined);
});
test("a newer match must belong to this Railway environment and commit", async () => {
  for (const change of [
    { sha: oldSha }, { environment: "production" }, { payload: { environmentId: "other" } },
    { creator: { login: "someone-else" } }, { created_at: deployment.created_at },
  ]) assert.equal(await classify({ deployments: [{ ...newer, ...change }] }), undefined);
});
test("the newer deployment must have been successful when the repeat was posted", async () => {
  for (const newStatuses of [[], [inactive], [{ ...success, state: "failure" }, previous],
    [{ ...success, creator: { login: "someone-else" } }]]) {
    assert.equal(await classify({ newStatuses }), undefined);
  }
});
test("an inconclusive latest candidate cannot fall back to an older success for the same SHA", async () => {
  const latest = { ...newer, id: 103, created_at: "2026-11-30T15:30:00Z" };
  assert.equal(await classify({ deployments: [latest, newer] }), undefined);
});

test("a production repeat requires a newer successful deployment in production", async () => {
  const target = { ...deployment, environment: "CurateDS / production", payload: { environmentId: "prod-id" } };
  const prod = { ...newer, environment: target.environment, payload: target.payload };
  assert.deepEqual(await classify({ target, deployments: [prod] }), prod);
  assert.equal(await classify({ target, deployments: [newer] }), undefined);
});

const project = "https://railway.com/project/eda7c331-a1a5-4885-90ec-6b11f2d25e83/service/";
const webId = "c64c67c4-b8af-4bac-86b8-14bb20fcb50a";
const apiId = "bf5c2ea4-e057-4b48-8ae9-48013312399d";
const started = "2026-11-30T14:53:44Z"; // Railway writes the skip just before the GitHub deployment.
function serviceStatus(id, deployed) {
  const url = new URL(project + id);
  if (deployed) {
    url.searchParams.set("id", "17f65bb1-447e-4a2e-8f09-94134bb7fea5");
    url.searchParams.set("environmentId", deployment.payload.environmentId);
  }
  return { creator: railway, state: "success", target_url: url.href,
    created_at: deployed ? previous.created_at : started,
    description: deployed ? "Success - service.example" : "No deployment needed - watched paths not modified" };
}
function services(statuses, attempts = [deployment]) {
  return Object.keys(deploymentInstances(deployment, previous, statuses, attempts));
}

test("Railway service statuses select web-only, API-only and combined deployments", () => {
  for (const [web, api, expected] of [
    [true, false, ["web"]], [false, true, ["api"]], [true, true, ["web", "api"]],
  ]) assert.deepEqual(services([serviceStatus(webId, web), serviceStatus(apiId, api)]), expected);
});

function scopedSkip(id) {
  return { ...serviceStatus(id, true), description: serviceStatus(id, false).description };
}

test("scoped watch-path skips exclude only the skipped service", () => {
  assert.deepEqual(services([scopedSkip(webId), serviceStatus(apiId, true)]), ["api"]);
  assert.deepEqual(services([serviceStatus(webId, true), scopedSkip(apiId)]), ["web"]);
});

test("a successful notification must include a deployed service", () => {
  assert.throws(() => services([scopedSkip(webId), scopedSkip(apiId)]), /no.*deploy/i);
  assert.throws(() => services([serviceStatus(webId, false), scopedSkip(apiId)]), /no.*deploy/i);
});

test("scoped skips still require trusted, timely service evidence and a deployment ID", () => {
  const skip = scopedSkip(apiId);
  for (const change of [
    { creator: { login: "other" } }, { state: "pending" },
    { created_at: started }, { created_at: repeat.created_at },
    { target_url: skip.target_url.replace("beta-id", "prod-id") },
    { target_url: skip.target_url.replace(project, "https://example.org/") },
    { target_url: skip.target_url.replace(apiId, webId) },
    { target_url: skip.target_url.replace(/id=[^&]+&/, "") },
  ]) assert.throws(() => services([serviceStatus(webId, true), { ...skip, ...change }]), /api/i);
});

test("unknown, pending, untrusted and wrong-environment evidence cannot narrow SHA checks", () => {
  const web = serviceStatus(webId, true);
  const api = serviceStatus(apiId, true);
  for (const other of [
    [], [{ ...api, creator: { login: "other" } }], [{ ...api, state: "pending" }, api],
    [{ ...api, target_url: api.target_url.replace("beta-id", "prod-id") }],
    [{ ...api, created_at: repeat.created_at }], [{ ...api, target_url: "https://example.org/" }],
    [{ ...serviceStatus(apiId, false), description: "Unknown" }],
  ]) assert.throws(() => services([web, ...other]), /api/i);
  assert.throws(() => services([web, serviceStatus(apiId, false)], [deployment, {
    ...deployment, id: 999, payload: { environmentId: "production" },
  }]), /api/i);
  assert.throws(() => services([serviceStatus(webId, false), serviceStatus(apiId, false)]), /no.*deploy/i);
});

test("an API-only repeat uses the live API; a combined repeat can be superseded by an API rollout", async () => {
  const probes = [];
  const live = service => {
    probes.push(service);
    return service === "api" ? newSha : oldSha;
  };
  assert.deepEqual(await classify({ services: ["api"], live }), newer);
  assert.deepEqual(probes, ["api"]);
  probes.length = 0;
  assert.deepEqual(await classify({ services: ["web", "api"], live }), newer);
  assert.deepEqual(probes, ["web", "api"]);
});

const instances = {
  web: "0eadd4e7-83b8-42b5-ae1e-ee1cb6d8b0ca",
  api: "d375315d-e18f-4bab-89d1-9d198f6ea0e0",
};
const progress = { ...previous, id: 1, state: "in_progress" };
const history = [repeat, previous, progress];
const label = (status = repeat, records = history, deployed = instances, target = deployment) =>
  smokeStepName(target, status, records, deployed);

test("consecutive successes for the same service deployments share one smoke step even out of order", () => {
  const name = label(previous, [previous, progress]);
  assert.ok(name);
  assert.equal(label(), name);
  assert.equal(label(previous), name);
  assert.deepEqual(deploymentInstances(deployment, previous,
    [serviceStatus(webId, true), serviceStatus(apiId, false)], [deployment]),
    { web: "17f65bb1-447e-4a2e-8f09-94134bb7fea5" });
});

test("a fresh deployment, a new attempt or a different deployed service instance gets a new check on the same SHA", () => {
  const name = label();
  assert.notEqual(label(repeat, history, instances, { ...deployment, id: 202 }), name);
  assert.notEqual(label(repeat, [repeat, { ...progress, id: 3 }, previous, progress]), name);
  for (const service of ["web", "api"]) {
    assert.notEqual(label(repeat, history, { ...instances, [service]: "10000000-0000-0000-0000-000000000001" }), name);
    assert.notEqual(label(repeat, history, { [service]: instances[service] }), name);
  }
  assert.equal(label(repeat, [previous, progress]), undefined);
});

test("duplicates reuse the exact executed step and preserve failure; incomplete checks provide no evidence", async () => {
  const name = label();
  const run = { id: 1010, event: "deployment_status", head_sha: deployment.sha,
    status: "completed", conclusion: "success" };
  const passed = { name, conclusion: "success" };
  const find = async (runs, steps, jobConclusion = "success") => previousSmokeRun(deployment, name, 2020, async path => {
    if (path.startsWith("actions/workflows/beta-smoke.yml/runs?")) {
      const query = new URLSearchParams(path.split("?")[1]);
      assert.equal(query.get("event"), "deployment_status");
      assert.equal(query.get("head_sha"), deployment.sha);
      return [{ workflow_runs: runs }];
    }
    assert.ok(path.startsWith("actions/runs/1010/jobs?"));
    return [{ jobs: [{ status: "completed", conclusion: jobConclusion, steps }] }];
  });
  assert.equal((await find([run], [passed])).id, run.id);
  const failed = { ...run, conclusion: "failure" };
  assert.equal((await find([failed], [{ name, conclusion: "failure" }], "failure")).conclusion, "failure");
  assert.equal(await find([failed], [{ name, conclusion: "skipped" }], "failure"), undefined);
  for (const change of [{ id: 2020 }, { event: "workflow_dispatch" }, { head_sha: newSha },
    { conclusion: "failure" }, { conclusion: "cancelled" }, { status: "in_progress" }]) {
    assert.equal(await find([{ ...run, ...change }], [passed]), undefined);
  }
  for (const step of [{ name, conclusion: "skipped" }, { ...passed, conclusion: "failure" },
    { ...passed, name: "Check live deployment" }, { ...passed, name: label(repeat, history, { web: instances.web }) }]) {
    assert.equal(await find([run], [step]), undefined);
  }
});

const historical = id => ({ ...serviceStatus(id, false), created_at: "2026-11-30T14:40:00Z" });
function isolated(id, peer) {
  const done = serviceStatus(id, true);
  return [done, { ...done, state: "pending", created_at: started }, historical(id), historical(peer)];
}

test("isolated redeploys pin only the fresh instance after an earlier skipped push", () => {
  for (const [id, peer, service] of [[apiId, webId, "api"], [webId, apiId, "web"]]) {
    const records = isolated(id, peer);
    assert.deepEqual(services(records), [service]);
    const prior = { ...serviceStatus(peer, true), created_at: historical(peer).created_at };
    const fresh = records.slice(0, 3);
    assert.throws(() => services([...fresh, prior]), /missing/i); // Same instance cannot prove an earlier deploy.
    prior.target_url = prior.target_url.replace("17f6", "1234");
    assert.deepEqual(services([...fresh, prior]), [service]);
    prior.target_url = prior.target_url.replace("beta-id", "production-id");
    assert.throws(() => services([...fresh, prior]), /missing/i);
  }
});

test("an isolated redeploy needs a unique matching start and no competing peer activity", () => {
  const [done, start, old, peer] = isolated(apiId, webId);
  for (const records of [
    [done, old, peer], [done, start, old], [done, start, peer],
    [done, { ...start, creator: { login: "other" } }, old, peer],
    [done, { ...start, created_at: old.created_at }, old, peer],
    [done, { ...start, target_url: start.target_url.replace("17f6", "1234") }, old, peer],
    [done, { ...done, state: "failure", created_at: deployment.created_at }, start, old, peer],
    [done, start, { ...serviceStatus(webId, true), state: "pending", created_at: started }, old, peer],
    [done, start, { ...serviceStatus(webId, true), creator: { login: "other" } }, old, peer],
    [done, start, { ...peer, creator: { login: "other" } }, old],
  ]) assert.throws(() => services(records), /web/i);
  assert.throws(() => services([done, start, old, peer], [deployment, { ...deployment, id: 202 }]), /web/i);
});
