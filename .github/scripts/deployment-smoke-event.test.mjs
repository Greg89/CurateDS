import assert from "node:assert/strict";
import test from "node:test";
import { deploymentServices, supersedingDeployment } from "./deployment-smoke-event.mjs";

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
const repeat = { ...previous, id: 4, created_at: "2026-11-30T15:31:46Z" };
const inactive = { ...success, id: 5, state: "inactive", created_at: "2026-11-30T15:31:50Z" };

function classify({ oldStatuses = [repeat, previous], deployments = [newer],
  newStatuses = [inactive, success], live = newSha, target = deployment, services = ["web"] } = {}) {
  const data = new Map([
    ["deployments/101/statuses?per_page=100", oldStatuses],
    [`deployments?sha=${newSha}&${new URLSearchParams({ environment: target.environment })}&per_page=100`, deployments],
    ["deployments/102/statuses?per_page=100", newStatuses],
    ["deployments/103/statuses?per_page=100", [{ ...success, state: "failure" }]],
  ]);
  return supersedingDeployment({ deployment: target, deployment_status: repeat }, {
    services, liveCommit: async service => typeof live === "function" ? live(service) : live,
    api: async (path) => {
      assert.ok(data.has(path), `Unexpected API request: ${path}`);
      return data.get(path);
    },
  });
}

test("late duplicate after a newer successful deployment is explicitly superseded", async () => {
  assert.deepEqual(await classify(), newer);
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
  return deploymentServices(deployment, previous, statuses, attempts);
}

test("Railway service statuses select web-only, API-only and combined deployments", () => {
  for (const [web, api, expected] of [
    [true, false, ["web"]], [false, true, ["api"]], [true, true, ["web", "api"]],
  ]) assert.deepEqual(services([serviceStatus(webId, web), serviceStatus(apiId, api)]), expected);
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
