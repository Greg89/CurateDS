import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readSource, candidate, promotion, evidence, releaseNotes, verifyLive } from "./release.mjs";

const base = "a".repeat(40), head = "b".repeat(40), merge = "c".repeat(40);
const repo = { full_name: "Greg89/CurateDS" };
const pr = { number: 4, merged: true, merge_commit_sha: merge,
  base: { repo, ref: "main", sha: base }, head: { repo, ref: "develop", sha: head } };
const source = { version: "v1.2.3", base, revision: head, summary: "New gallery",
  changes: ["Choose a cover"], migrations: "Internal database note", configuration: "None",
  acceptance: "Check gallery", rollback: "Revert via PR" };
const path = "releases/v1.2.3.json";

test("exactly one additive release with complete reviewed copy", () => {
  assert.equal(candidate([path], source, base), path);
  for (const paths of [[], [path, "releases/v2.0.0.json"], ["releases/latest.json"]])
    assert.throws(() => candidate(paths, source, base));
  for (const patch of [{base: head}, {version: "v1.2.4"}, {version:[source.version]}, {revision:[head]}, {summary: "TODO"},
    {changes: []}, {changes: [" "]}, {rollback: ""}, {revision: "../develop"}])
    assert.throws(() => candidate([path], {...source, ...patch}, base));
  assert.equal(releaseNotes(source), "New gallery\n\n- Choose a cover");
});

test("production requires same-repository promotion with both reviewed parents", () => {
  promotion(pr, [base, head], merge);
  for (const parents of [[base], [head, base], [merge, head]])
    assert.throws(() => promotion(pr, parents, merge));
  for (const patch of [{merged:false}, {merge_commit_sha:head},
    {head:{...pr.head,ref:"feature"}}, {head:{...pr.head,repo:{full_name:"fork"}}}])
    assert.throws(() => promotion({...pr,...patch}, [base,head], merge));
});

const pass = {status:"completed",conclusion:"success"};
const run = {...pass,head_sha:head,head_branch:"develop",head_repository:repo,event:"pull_request"};
const jobs = ["backend","frontend","Ready for production review"].map(name =>
  ({name, ...pass, steps:[{name:"Verify beta for #4 at " + base,conclusion:"success"}]}));

test("missing, stale, foreign, skipped or superseded evidence cannot pass", () => {
  evidence(run, jobs, head, pr);
  for (const patch of [{status:"in_progress"}, {event:"push"}, {head_sha:base},
    {head_repository:null}, {head_branch:"other"}, {conclusion:"failure"}])
    assert.throws(() => evidence({...run,...patch},jobs,head,pr));
  for (const incomplete of [jobs.slice(1),jobs.slice(0,2),[...jobs,jobs[0]],
    [...jobs.slice(0,2),{...jobs[2],steps:[]}], [{...jobs[0],conclusion:"skipped"},...jobs.slice(1)]])
    assert.throws(() => evidence(run,incomplete,head,pr));
  assert.throws(() => evidence(run,jobs,head,{...pr,number:5}));
  evidence({...run,head_branch:"main",event:"push"}, jobs.slice(0,2), head);
});

test("live smoke pins each service independently and rejects different build inputs", async () => {
  const observed = [];
  const probe = async url => url.includes("client") ? head : base;
  await verifyLive("beta", head, probe, (sha, target, service) => {
    observed.push([sha,target,service]); return true;
  }, async (_, options) => {
    assert.equal(options.expectedCommit,head);
    assert.equal(options.expectedApiCommit,base);
  });
  assert.ok(observed.some(([sha,,service]) => sha===base && service==="api"));
  await assert.rejects(verifyLive("beta",head,probe,()=>false,assert.fail));
  await assert.rejects(verifyLive("beta",head,async()=>null,()=>true,assert.fail));
});

test("only the promotion has a read-only readiness job after both CI jobs", () => {
  const ci = readFileSync(".github/workflows/ci.yml", "utf8");
  const job = ci.slice(ci.indexOf("  release-preview:"));
  for (const text of ["name: Ready for production review", "needs: [backend, frontend]",
    "github.base_ref == 'main'", "github.head_ref == 'develop'",
    "github.event.pull_request.head.repo.full_name == github.repository",
    '- name: "Verify beta for #${{ github.event.pull_request.number }} at ${{ github.event.pull_request.base.sha }}"',
    "contents: read", "fetch-depth: 0", "node tools/release.mjs preview"])
    assert.ok(job.includes(text), text);
  assert.doesNotMatch(job, /: write/);
});

test("publication requires a manual main dispatch and runs no dependency installation", () => {
  const file = readFileSync(".github/workflows/publish-release.yml","utf8");
  assert.match(file, /on:\s+workflow_dispatch:\s+permissions: \{\}/);
  for (const text of ["github.ref == 'refs/heads/main'", "github.actor == github.repository_owner",
    "github.triggering_actor == github.repository_owner", "contents: write", "actions: read",
    "pull-requests: read", "persist-credentials: false", "node tools/release.mjs publish"])
    assert.ok(file.includes(text), text);
  assert.doesNotMatch(file,/npm |pull_request_target|secrets\./);
});

test("a real source round trip detects stale inventory and permits copy edits", () => {
  const original = process.cwd();
  const inherited = process.env;
  const script = join(original, "tools", "release.mjs");
  const temp = mkdtempSync(join(tmpdir(), "curateds-release-"));
  try {
    // Git's explicit directory and index overrides take precedence over cwd.
    process.env = Object.fromEntries(Object.entries(inherited).filter(([key]) => !/^GIT_/i.test(key)));
    process.chdir(temp);
    assert.ok(!Object.keys(process.env).some(key => /^GIT_(DIR|WORK_TREE|INDEX_FILE)$/i.test(key)),
      "Fixture must not inherit Git repository settings");
    const git = (...args) => execFileSync("git", args, { encoding:"utf8" }).trim();
    git("init", "-q", "-b", "feature/test");
    git("config", "user.name", "Test");
    git("config", "user.email", "test@example.invalid");
    git("config", "commit.gpgsign", "false");
    git("config", "core.hooksPath", ".disabled-hooks");
    const commit = () => {
      git("add", ".");
      git("commit", "-qm", "fixture");
      return git("rev-parse", "HEAD");
    };
    writeFileSync("app", "one");
    const main = commit();
    git("update-ref", "refs/remotes/origin/main", main);
    writeFileSync("app", "two");
    const revision = commit();
    git("update-ref", "refs/remotes/origin/develop", revision);
    execFileSync(process.execPath, [script, "source", "v1.2.3"]);
    const draft = JSON.parse(readFileSync(path, "utf8"));
    assert.equal(draft.base, main);
    assert.equal(draft.revision, revision);
    assert.throws(() => readSource(main, commit()), /Complete/);
    writeFileSync(path, JSON.stringify({...source, base:main, revision}));
    assert.equal(readSource(main, commit()).summary, source.summary);
    writeFileSync("app", "three");
    assert.throws(() => readSource(main, commit()), /Candidate changed/);
  } finally {
    process.env = inherited;
    process.chdir(original);
    rmSync(temp, {recursive:true, force:true});
  }
});
