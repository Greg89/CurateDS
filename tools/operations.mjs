import { execFileSync } from "node:child_process";
import { appendFileSync, existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";

const repo = "Greg89/CurateDS";
const url = "https://github.com/" + repo;
const week = 7 * 86400000;
const iso = time => new Date(time).toISOString().slice(0,19) + "Z";
const guides = ["README.md","AGENTS.md","docs/engineering/agent-workflow.md",
  "docs/engineering/definition-of-done.md","docs/engineering/independent-review.md",
  "docs/release-process.md","docs/operations.md"];
const read = file => readFileSync(file, "utf8");

export function drift(
  docs = Object.fromEntries(guides.map(file => [file, read(file)])),
  root = JSON.parse(read("package.json")).scripts,
  web = JSON.parse(read("apps/web/package.json")).scripts,
  exists = existsSync,
) {
  const findings = [];
  for (const [file, content] of Object.entries(docs)) {
    for (const [, path] of content.matchAll(/\]\(([^)#]+)(?:#[^)]*)?\)/g)) {
      if (!/^https?:/.test(path) && !exists(join(dirname(file), path)))
        findings.push(file + " missing link target " + path);
    }
    for (const [, command, workspace] of content.matchAll(/\bnpm run ([\w:-]+)( --workspace @curateds\/web)?/g)) {
      if (!Object.hasOwn(workspace ? web : root, command))
        findings.push(file + " missing script " + command);
    }
  }
  return findings;
}

function pages(path) {
  return JSON.parse(execFileSync("gh", ["api","--paginate","--slurp","repos/" + repo + "/" + path],
    {encoding:"utf8", maxBuffer:64*1024*1024, timeout:60000, stdio:["ignore","pipe","pipe"]}));
}

export function collect(fetchPages = pages, now = Date.now()) {
  const start = iso(now - 2*week);
  const data = fetchPages("actions/runs?per_page=100&created=" + encodeURIComponent(start + ".." + iso(now)));
  const runs = data.flatMap(page => page.workflow_runs);
  if (new Set(runs.map(run => run.id)).size !== data[0].total_count || runs.length !== data[0].total_count)
    throw Error("Incomplete run history");
  const queue = fetchPages("issues?state=open&per_page=100");
  if (!queue.length || !queue.every(Array.isArray)) throw Error("Missing work queue");
  const jobs = id => fetchPages("actions/runs/" + id + "/jobs?filter=latest&per_page=100").flatMap(p => p.jobs);
  // Deployments can fail before any live smoke job starts.
  const deployments = [];
  const environments = new Map([["CurateDS / beta", "Beta"], ["CurateDS / production", "Production"]]);
  for (const item of fetchPages("deployments?per_page=100").flat()) {
    const environment = environments.get(item.environment);
    if (!environment || item.creator?.login !== "railway-app[bot]" || Date.parse(item.created_at) < now-week) continue;
    if (!Number.isSafeInteger(item.id) || !/^[a-f0-9]{40}$/.test(item.sha)) throw Error("Invalid deployment");
    const latest = fetchPages("deployments/" + item.id + "/statuses?per_page=100").flat()
      .find(status => status.creator?.login === "railway-app[bot]");
    const known = ["success","inactive","error","failure","queued","pending","in_progress"];
    const state = known.includes(latest?.state) ? latest.state : "unknown";
    deployments.push(`- ${environment} deployment ${item.id} · ${state} · [${item.sha.slice(0,7)}](${url}/commit/${item.sha})`);
  }
  return {now, runs, issues:queue.flat(), jobs, deployments};
}

function category(run) {
  if (run.path === ".github/workflows/ci.yml") {
    if (run.event === "pull_request") return "PR CI";
    if (run.event === "push" && run.head_branch === "develop") return "Develop CI";
    if (run.event === "push" && run.head_branch === "main") return "Main CI";
  }
  if (run.path === ".github/workflows/publish-release.yml") return "Release notes";
  if (run.path === ".github/workflows/beta-smoke.yml") {
    const title = run.event === "deployment_status" ? /^Smoke check · CurateDS \/ (beta|production)$/ :
      run.event === "workflow_dispatch" ? /^Smoke check · (beta|production)$/ : null;
    const environment = title?.exec(run.display_title)?.[1];
    if (!environment) return "Unknown smoke";
    return environment === "beta" ? "Beta smoke" : "Production smoke";
  }
}

function outcome(run, group, jobs) {
  if (run.status !== "completed" || group === "Unknown smoke") return "unknown";
  if (["failure","timed_out","startup_failure","action_required"].includes(run.conclusion)) return "failed";
  if (["skipped","cancelled"].includes(run.conclusion)) return "excluded";
  if (run.conclusion !== "success") return "unknown";
  if (!group.endsWith("smoke")) return "passed";

  // A duplicate notification can succeed without executing the live check.
  const steps = jobs(run.id).filter(job => job.conclusion === "success").flatMap(job => job.steps ?? []);
  const live = steps.find(step => /^Check live deployment \([a-f0-9]{64}\)$/.test(step.name) ||
    step.name === "Check " + group.split(" ")[0].toLowerCase() + " live deployment");
  if (live?.conclusion === "skipped") return "excluded";
  return live?.conclusion === "success" ? "passed" : "unknown";
}

function links(items, path) {
  const list = items.slice(0,10).map(n => "[#" + n + "](" + url + "/" + path + "/" + n + ")");
  if (items.length > 10) list.push("+" + (items.length - 10) + " more");
  return list.join(", ");
}

export function report({now,runs,issues,jobs,deployments = []}) {
  const out = ["# CurateDS operational review", "",
    "Current week " + iso(now-week) + " to " + iso(now) + ". Prior week starts " + iso(now-2*week) + ".",
    "", "Runs by creation time, latest attempt only. Reruns overlap other columns. Excluded includes skipped, cancelled and reused smoke checks. Pending includes missing evidence.",
    "", "| Workflow | Passed | Failed | Excluded | Pending | Reruns | Prior failed / decided |",
    "| --- | ---: | ---: | ---: | ---: | ---: | ---: |"];
  const followup = [], smokeEvidence = [];
  for (const group of ["PR CI","Develop CI","Main CI","Beta smoke","Production smoke","Unknown smoke","Release notes"]) {
    const current = {passed:0, failed:0, excluded:0, unknown:0};
    let priorFailed = 0, decided = 0, retries = 0;
    const attention = [], verified = [];
    for (const run of runs) {
      const age = now - Date.parse(run.created_at);
      if (category(run) !== group || age <= 0 || age > 2*week) continue;
      if (!Number.isSafeInteger(run.id) || !Number.isFinite(age)) throw Error("Invalid workflow record");
      const state = outcome(run, group, jobs);
      if (age > week) {
        if (state === "failed") priorFailed++;
        if (["passed","failed"].includes(state)) decided++;
        continue;
      }
      current[state]++;
      if (group.endsWith("smoke") && state === "passed") verified.push(run.id);
      if (run.run_attempt > 1) retries++;
      if (state === "failed" || state === "unknown" || run.run_attempt > 1) attention.push(run.id);
    }
    if (group === "Unknown smoke" && !attention.length) continue;
    out.push(`| ${group} | ${current.passed} | ${current.failed} | ${current.excluded} | ${current.unknown} | ${retries} | ${priorFailed}/${decided} |`);
    if (verified.length) smokeEvidence.push("- " + group + " · " + links(verified, "actions/runs"));
    if (attention.length) followup.push("- " + group + " · " + links(attention, "actions/runs"));
  }
  out.push("", "## Investigate failures, incomplete checks and reruns", "",
    ...(followup.length ? followup : ["No matching runs to investigate in this window."]),
    "", "## Successful live checks this week", "",
    ...(smokeEvidence.length ? smokeEvidence : ["No successful live steps observed."]),
    "", "Zero observations give no health evidence. Check [Actions](" + url + "/actions) and Railway for missing deployments.",
    "", "## Railway attempts created this week", "",
    "Latest platform state at collection time. Confirm live checks separately, including for a redeploy of the same revision.", "",
    ...(deployments.length ? deployments : ["No matching Railway attempts observed."]),
    "", "## Open work at collection time", "");
  for (const label of ["dependencies","bug","technical-debt","needs decision"]) {
    const dependency = label === "dependencies";
    const selected = issues.filter(item => Boolean(item.pull_request) === dependency &&
      (item.labels.some(l => l.name === label) || (dependency && item.user?.login === "dependabot[bot]")));
    const ids = selected.map(item => item.number);
    if (!ids.every(Number.isSafeInteger)) throw Error("Invalid issue number");
    out.push("- " + (dependency ? "Dependency PRs" : label) + " (" + ids.length + ") " +
      links(ids, dependency ? "pull" : "issues"));
  }
  out.push("", "Review private dependency alerts separately. Choose a recurring cause, link the existing issue and define the next measurement using the [runbook](" + url + "/blob/develop/docs/operations.md).");
  return out.join("\n") + "\n";
}

if (import.meta.main) {
  const emit = text => {
    console.log(text);
    if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, text);
  };
  try {
    const findings = drift();
    emit(report(collect()) + "\nDocumentation link or command findings — " + findings.length + "\n");
    if (findings.length) {
      console.error(findings.join("\n"));
      process.exitCode = 1;
    }
  } catch {
    emit("Operational review incomplete. Check GitHub CLI authentication, permissions, API limits and checkout files. Missing data cannot establish health.\n");
    process.exitCode = 1;
  }
}
