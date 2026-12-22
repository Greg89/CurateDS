import assert from "node:assert/strict";
import test from "node:test";
import { verifyCompiler } from "./check-compiler.mjs";

const baseline = {
  requested: "~5.9.3",
  lockedRange: "~5.9.3",
  lockedVersion: "5.9.3",
  installed: "5.9.3",
  cli: "Version 5.9.3",
};

test("accepts a matching workspace compiler and checks its peers", () => {
  let checked = false;
  verifyCompiler(baseline, () => { checked = true; });
  assert.ok(checked);
});

test("rejects the stale workspace lock from #407 even after npm ci succeeds", () => {
  assert.throws(() => verifyCompiler({
    ...baseline, requested: "~7.1.2", lockedRange: "^5.9.3",
  }, () => {}), /workspace range/);
});

test("rejects a different installed package or an unexpected tsc on PATH", () => {
  for (const change of [{ installed: "5.9.2" }, { cli: "Version 7.1.2" }]) {
    assert.throws(() => verifyCompiler({ ...baseline, ...change }, () => {}), /compiler version/);
  }
});

test("propagates npm's invalid peer failure even when compiler versions agree", () => {
  assert.throws(() => verifyCompiler(baseline, () => { throw new Error("ELSPROBLEMS"); }), /ELSPROBLEMS/);
});
