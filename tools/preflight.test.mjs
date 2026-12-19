import test from "node:test";
import assert from "node:assert/strict";
import { preflight } from "./preflight.mjs";

function fixture(fail, binding = "127.0.0.1:59432") {
  const calls = [];
  function run(command, args, env) {
    const line = [command, ...args].join(" ");
    calls.push({ line, env });
    if (fail?.test(line)) throw new Error("injected failure");
    if (line.startsWith("docker port ")) return binding;
    return "";
  }
  const execute = mode => preflight(mode, run, {
    curateds_test_postgres: "development",
    CURATEDS_TEST_LOCAL_MEDIA: "1",
    PLAYWRIGHT_DOCKER_IMAGE: "untrusted",
    PLAYWRIGHT_CHANNEL: "chrome",
  });
  return { execute, calls };
}

test("quick uses SQLite and runs shared checks without Docker or inherited overrides", () => {
  const { calls, execute } = fixture();
  execute("quick");
  assert.deepEqual(calls.map(c => c.line), [
    "dotnet test CurateDS.sln --verbosity minimal",
    "npm run check:web",
  ]);
  for (const call of calls) assert.deepEqual(call.env, {});
});

test("full scopes disposable resources to their respective steps", () => {
  const { calls, execute } = fixture();
  execute("full");
  assert.match(calls.find(c => c.line.startsWith("docker run")).line, /127\.0\.0\.1::5432/);
  const db = calls.filter(c => c.env.CURATEDS_TEST_POSTGRES);
  assert.equal(db.length, 1);
  assert.match(db[0].line, /^dotnet test/);
  assert.match(db[0].env.CURATEDS_TEST_POSTGRES, /Host=127\.0\.0\.1;Port=59432;/);
  const image = calls.find(c => c.line === "npm run test:e2e").env.PLAYWRIGHT_DOCKER_IMAGE;
  assert.ok(image.startsWith("curateds-preflight-"));
  assert.ok(calls.some(c => c.line.includes("-t " + image)));
  assert.equal(calls.at(-1).line, "docker image rm " + image);
});

test("untrusted port fails closed and releases only this database", () => {
  const { calls, execute } = fixture(null, "0.0.0.0:5432");
  assert.throws(() => execute("full"), /loopback/);
  assert.match(calls.at(-1).line, /^docker stop curateds-preflight-/);
  assert.ok(!calls.some(c => c.line.startsWith("dotnet test")));
});

test("backend failure stops PostgreSQL and aborts web checks", () => {
  const { calls, execute } = fixture(/^dotnet test/);
  assert.throws(() => execute("full"), /injected/);
  assert.match(calls.at(-1).line, /^docker stop /);
});

test("browser failure propagates after image cleanup", () => {
  const { calls, execute } = fixture(/test:e2e/);
  assert.throws(() => execute("full"), /injected/);
  assert.match(calls.at(-1).line, /^docker image rm /);
});

test("failed provisioning never removes someone else's container", () => {
  const { calls, execute } = fixture(/^docker run/);
  assert.throws(() => execute("full"), /injected/);
  assert.ok(!calls.some(c => c.line.startsWith("docker stop")));
});
