import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { checkDeployment } from "../apps/web/scripts/check-deployment.mjs";

const repo = "Greg89/CurateDS";
const sha = /^[0-9a-f]{40}$/;
const version = /^v(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;
const git = (...args) => execFileSync("git", args, {encoding:"utf8"}).trim();
const lines = text => text ? text.split(/\r?\n/) : [];
const tip = branch => git("rev-parse", "origin/" + branch);
const api = path => JSON.parse(execFileSync("gh", ["api", "repos/" + repo + "/" + path], {encoding:"utf8"}));
function requireThat(ok, message) {
  if (!ok) throw new Error(message);
}

export function candidate(paths, source, base) {
  requireThat(typeof source?.version === "string" && typeof source.revision === "string",
    "Release version and revision must be strings");
  const path = "releases/" + source.version + ".json";
  requireThat(paths.length === 1 && paths[0] === path && version.test(source.version),
    "Expected one versioned release source");
  requireThat(source.base === base && sha.test(base) && sha.test(source.revision),
    "Release source has a stale base or invalid revision");
  const complete = value => typeof value === "string" && value.trim() && !/\bTODO\b/i.test(value);
  requireThat(Array.isArray(source.changes) && source.changes.length &&
    [source.summary, ...source.changes, source.migrations, source.configuration,
      source.acceptance, source.rollback].every(complete), "Complete the release fields before review");
  return path;
}

export function releaseNotes(source) {
  return source.summary + "\n\n" + source.changes.map(change => "- " + change).join("\n");
}

export function readSource(base, head) {
  const paths = lines(git("diff", "--no-renames", "--name-only", base, head, "--", "releases"));
  requireThat(paths.length === 1 && /^releases\/v[\d.]+\.json$/.test(paths[0]),
    "Expected exactly one release source change");
  const source = JSON.parse(git("show", head + ":" + paths[0]));
  const path = candidate(paths, source, base);
  requireThat(!git("ls-tree", base, "--", path), "Previous releases are immutable");
  git("merge-base", "--is-ancestor", source.revision, head);
  requireThat(!git("diff", "--name-only", source.revision, head, "--", ".", ":(exclude)releases"),
    "Candidate changed after preparation. Refresh the release source");
  return source;
}

function checkBranches(pr) {
  requireThat(pr.base.repo?.full_name === repo && pr.head.repo?.full_name === repo &&
    pr.base.ref === "main" && pr.head.ref === "develop", "Expected develop to main in CurateDS");
}

export function promotion(pr, parents, merge) {
  checkBranches(pr);
  requireThat(pr.merged && pr.merge_commit_sha === merge && parents.length === 2 &&
    parents[0] === pr.base.sha && parents[1] === pr.head.sha, "Expected the reviewed two-parent promotion");
}

export function evidence(run, jobs, expected, pr) {
  const passed = item => item?.status === "completed" && item.conclusion === "success";
  requireThat(passed(run) && run.head_repository?.full_name === repo && run.head_sha === expected &&
    run.head_branch === (pr ? "develop" : "main") && run.event === (pr ? "pull_request" : "push"),
    "Latest CI run is missing, stale or unsuccessful");
  function required(name) {
    const matches = jobs.filter(job => job.name === name);
    requireThat(matches.length === 1 && passed(matches[0]), "Missing successful " + name);
    return matches[0];
  }
  required("backend");
  required("frontend");
  if (pr) {
    const step = "Verify beta for #" + pr.number + " at " + pr.base.sha;
    requireThat(required("Ready for production review").steps?.some(s =>
      s.name === step && s.conclusion === "success"), "Readiness did not verify this PR and base");
  }
}

function verifyCI(expected, pr) {
  const query = new URLSearchParams({head_sha:expected, event:pr ? "pull_request" : "push",
    branch:pr ? "develop" : "main", per_page:"1"});
  const [run] = api("actions/workflows/ci.yml/runs?" + query).workflow_runs;
  requireThat(run, "No matching CI run");
  evidence(run, api("actions/runs/" + run.id + "/jobs?filter=latest&per_page=100").jobs, expected, pr);
  console.log("Verified " + run.html_url);
}

const origins = {
  beta: ["https://curateds-client-beta.up.railway.app", "https://curateds-server-beta.up.railway.app"],
  production: ["https://curateds-client-production.up.railway.app", "https://curateds-production.up.railway.app"],
};
async function liveSha(origin) {
  const response = await fetch(origin + "/health", {redirect:"error", signal:AbortSignal.timeout(15000)});
  await response.body?.cancel();
  requireThat(response.status === 200, "Service unavailable");
  return response.headers.get("x-curateds-commit");
}

// Keep in sync with Docker COPY inputs and Railway service configuration.
function sameInputs(live, target, service) {
  git("merge-base", "--is-ancestor", live, target);
  const inputs = service === "web" ? ["apps/web", "package.json", "package-lock.json"] :
    ["apps/api", "packages", "CurateDS.sln", "Directory.Build.props", "global.json", "railway.toml"];
  return !git("diff", "--name-only", live, target, "--", ".dockerignore", ...inputs);
}

export async function verifyLive(environment, target, probe = liveSha, matches = sameInputs, smoke = checkDeployment) {
  const [web, apiOrigin] = origins[environment];
  const [expectedCommit, expectedApiCommit] = await Promise.all([probe(web), probe(apiOrigin)]);
  for (const [service, live] of [["web", expectedCommit], ["api", expectedApiCommit]]) {
    requireThat(sha.test(live) && (live === target || matches(live, target, service)),
      "Missing or different deployed inputs for " + service);
    console.log(environment, service, live);
  }
  await smoke(web, {apiOrigin, expectedCommit, expectedApiCommit});
}

function inventory(base, revision) {
  const commits = lines(git("log", "--first-parent", "--format=%H", base + ".." + revision));
  const changes = lines(git("diff", "--name-only", base, revision));
  requireThat(changes.length, "No candidate changes");
  return commits.map(hash => {
    const title = git("show", "-s", "--format=%s", hash);
    const number = title.match(/^Merge pull request #(\d+) |\(#(\d+)\)$/);
    return number ? "#" + (number[1] ?? number[2]) : hash.slice(0,12);
  }).join(", ");
}

function newSource(tag) {
  requireThat(version.test(tag), "Supply a version such as v1.0.0");
  const base = tip("main"), revision = tip("develop");
  requireThat(git("rev-parse", "HEAD") === revision && !git("status", "--porcelain"),
    "Start on a clean feature branch at current origin/develop");
  requireThat(git("branch", "--show-current").startsWith("feature/"), "Use a feature branch");
  console.log("Included changes:", inventory(base, revision));
  mkdirSync("releases", {recursive:true});
  const source = {version:tag, base, revision, summary:"TODO", changes:["TODO"],
    migrations:"TODO", configuration:"TODO", acceptance:"TODO", rollback:"TODO"};
  writeFileSync("releases/" + tag + ".json", JSON.stringify(source,null,2) + "\n", {flag:"wx"});
}

function current(branch, expected) {
  requireThat(api("git/ref/heads/" + branch).object.sha === expected, branch + " moved. Refresh evidence");
}

function unusedTag(source) {
  requireThat(!api("git/matching-refs/tags/" + source.version).some(r =>
    r.ref === "refs/tags/" + source.version), "Tag already exists");
}

function prepare() {
  const base = tip("main"), head = tip("develop");
  const source = readSource(base, head);
  unusedTag(source);
  const title = "Release " + source.version;
  const marker = "<!-- curateds-release -->";
  const body = [marker, releaseNotes(source), "## Owner review",
    "Included PRs and commits — " + inventory(base, source.revision),
    "Base " + base + " · Candidate " + head,
    "Migrations — " + source.migrations, "Configuration — " + source.configuration,
    "Acceptance — " + source.acceptance, "Rollback — " + source.rollback,
    "Freeze develop. Require backend, frontend and Ready for production review. Owner merge commit only."
  ].join("\n\n");
  const [existing] = api("pulls?state=open&base=main&head=Greg89:develop");
  if (existing) {
    checkBranches(existing);
    requireThat(existing.draft && existing.body?.startsWith(marker), "Refusing to overwrite unrelated or ready PR");
  }
  current("main",base);
  current("develop",head);
  const args = existing ? ["edit", String(existing.number)] :
    ["create","--draft","--base","main","--head","develop"];
  execFileSync("gh", ["pr", ...args, "--repo", repo, "--title", title, "--body-file", "-"],
    {input:body, stdio:["pipe","inherit","inherit"]});
}

async function preview() {
  const {BASE, HEAD, GITHUB_SHA} = process.env;
  requireThat(sha.test(BASE) && sha.test(HEAD) && sha.test(GITHUB_SHA), "Missing candidate revisions");
  const source = readSource(BASE, HEAD);
  requireThat(!git("diff","--name-only",HEAD,GITHUB_SHA), "Merge result differs from beta candidate");
  unusedTag(source);
  await verifyLive("beta",HEAD);
  current("main",BASE);
  current("develop",HEAD);
  console.log("Verified candidate", source.version, HEAD);
}

async function publish() {
  const merge = process.env.GITHUB_SHA;
  requireThat(sha.test(merge) && process.env.GITHUB_REF === "refs/heads/main", "Run on main");
  current("main",merge);
  const parents = git("show","-s","--format=%P",merge).split(" ");
  const prs = api("commits/" + merge + "/pulls").filter(p => p.merge_commit_sha === merge && p.base.ref === "main");
  requireThat(prs.length === 1, "Expected one production PR");
  const pr = api("pulls/" + prs[0].number);
  promotion(pr, parents, merge);
  const [base, head] = parents;
  requireThat(!git("diff","--name-only",head,merge), "Production differs from reviewed tree");
  const source = readSource(base, head);
  await verifyLive("production",merge);
  verifyCI(head, pr);
  verifyCI(merge);
  current("main",merge);
  unusedTag(source);
  const result = execFileSync("gh", ["api","repos/" + repo + "/releases","--input","-"], {
    input:JSON.stringify({tag_name:source.version, target_commitish:merge,
      name:source.version, body:releaseNotes(source)}), encoding:"utf8"
  });
  console.log(JSON.parse(result).html_url);
}

if (import.meta.main) {
  const [, , action, tag] = process.argv;
  if (action === "source") newSource(tag);
  else if (action === "prepare") prepare();
  else if (action === "preview") await preview();
  else if (action === "publish") await publish();
  else throw new Error("Unknown release action");
}
