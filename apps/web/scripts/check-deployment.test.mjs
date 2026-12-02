import assert from "node:assert/strict";
import test from "node:test";
import { checkDeployment } from "./check-deployment.mjs";

const origin = "https://test.invalid";
const sha = "a".repeat(40);
const old = "b".repeat(40);
function healthy(commit = sha) {
  return Response.json({ application: "curateds-web-v2" }, {
    headers: { "x-curateds-commit": commit },
  });
}

function fixture(health, options = {}, apiCommit = () => old) {
  const paths = [];
  const logs = [];
  const waits = [];
  const responses = {
    "/": () => new Response('<a href="/auth/login?returnTo=">CurateDS</a><script src="/_next/app.js"></script>'),
    "/_next/app.js": () => new Response("", { headers: { "content-type": "application/javascript" } }),
    "/api/collections": () => new Response(null, { status: 401 }),
    "/collections": () => Response.redirect(origin + "/auth/login", 307),
    "/auth/login": () => Response.redirect("https://auth.invalid/authorize?code_challenge_method=S256&redirect_uri=" + origin + "/auth/callback"),
    "/showcase.css": () => new Response("", { headers: { "content-type": "text/css" } }),
  };
  const run = () => checkDeployment(origin, {
    expectedCommit: sha, waitForReady: true,
    fetcher: async (url) => {
      const path = new URL(url).pathname;
      if (new URL(url).origin === "https://api.test.invalid") {
        paths.push("api:" + path);
        const commit = apiCommit();
        return new Response("Healthy", { headers: commit ? { "X-CurateDS-Commit": commit } : {} });
      }
      paths.push(path);
      if (path === "/health") return health();
      if (path.startsWith("/showcase/")) return new Response("", {
        status: 404, headers: { "cache-control": "no-store" },
      });
      return responses[path]();
    },
    log: (line) => logs.push(line),
    sleep: async (ms) => waits.push(ms),
    ...options,
  });
  return { run, paths, logs, waits, responses };
}

test("waits only at initial readiness and records transport, HTTP and rollout SHA evidence", async () => {
  const sequence = [
    () => { throw new TypeError("secret network details", { cause: { code: "ECONNRESET" } }); },
    () => new Response("secret response body", { status: 503 }),
    () => healthy(old), () => healthy(), () => healthy(),
  ];
  const { run, logs, paths, waits } = fixture(() => sequence.shift()());
  await run();
  assert.deepEqual(paths.slice(0, 5), ["/health", "/health", "/health", "/health", "/"]);
  assert.deepEqual(waits, [5000, 5000, 5000]);
  const output = logs.join("\n");
  for (const expected of ["ECONNRESET", "503", old, "before smoke", "after smoke"]) assert.ok(output.includes(expected));
  assert.doesNotMatch(output, /secret/);
});

test("a persistent readiness failure exhausts the budget before any route checks", async () => {
  const { run, paths, waits } = fixture(() => new Response(null, { status: 502 }));
  await assert.rejects(run, /502/);
  assert.deepEqual(paths, Array(6).fill("/health"));
  assert.equal(waits.length, 5);
});

test("unexpected readiness responses, invalid commit headers and strict runs fail immediately", async () => {
  for (const [response, options] of [
    [() => new Response(null, { status: 403 }), {}],
    [() => Response.json({ application: "other" }), {}],
    [() => new Response("private invalid JSON"), {}],
    [() => healthy("invalid"), {}],
    [() => healthy(old), { waitForReady: false }],
  ]) {
    const { run, paths, waits } = fixture(response, options);
    await assert.rejects(run, (error) => !error.message.includes("private"));
    assert.deepEqual(paths, ["/health"]);
    assert.deepEqual(waits, []);
  }
});

test("a functional failure and a SHA change after smoke never retry", async () => {
  const broken = fixture(healthy);
  broken.responses["/api/collections"] = () => new Response(null, { status: 200 });
  await assert.rejects(broken.run, /Anonymous/);
  assert.equal(broken.paths.at(-1), "/api/collections");
  assert.deepEqual(broken.waits, []);

  const revisions = [sha, old];
  const changed = fixture(() => healthy(revisions.shift()));
  await assert.rejects(changed.run, /commit/i);
  assert.deepEqual(changed.waits, []);
  assert.equal(changed.paths.filter((path) => path === "/health").length, 2);
});

test("only the selected services must serve their independently expected SHA on both sides of the suite", async () => {
  for (const [web, api] of [[true, false], [false, true], [true, true]]) {
    const f = fixture(() => healthy(web ? sha : old), {
      expectedCommit: web ? sha : undefined,
      expectedApiCommit: api ? sha : undefined,
      apiOrigin: "https://api.test.invalid",
    }, () => sha);
    await f.run();
    assert.equal(f.paths.filter(path => path === "/health").length, 2);
    assert.equal(f.paths.filter(path => path === "api:/health").length, api ? 2 : 0);
    assert.equal(f.logs.filter(line => line.startsWith("API deployment commit")).length, api ? 2 : 0);
  }
});
test("API-only checks reject missing or wrong API SHA and detect a mid-suite API switch", async () => {
  for (const commits of [[null], [sha], [old, sha]]) {
    const reads = [...commits];
    const f = fixture(() => healthy(old), { expectedCommit: undefined, expectedApiCommit: old,
      apiOrigin: "https://api.test.invalid", waitForReady: false }, () => reads.shift());
    await assert.rejects(f.run, /API.*commit/i);
    assert.deepEqual(reads, []);
    assert.deepEqual(f.waits, []);
  }
});

test("combined deploys fail if only the API changes after the web routes pass", async () => {
  const revisions = [sha, old];
  const f = fixture(healthy, { apiOrigin: "https://api.test.invalid", expectedApiCommit: sha },
    () => revisions.shift());
  await assert.rejects(f.run, /API deployment commit/);
  assert.equal(f.paths.at(-1), "api:/health");
  assert.deepEqual(f.waits, []);
});
