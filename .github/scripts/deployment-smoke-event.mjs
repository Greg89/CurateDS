import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { appendFile, readFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";

const railway = "railway-app[bot]";

const project = "https://railway.com/project/eda7c331-a1a5-4885-90ec-6b11f2d25e83/service/";
const serviceIds = { web: "c64c67c4-b8af-4bac-86b8-14bb20fcb50a", api: "bf5c2ea4-e057-4b48-8ae9-48013312399d" };
const watchPathSkip = "No deployment needed - watched paths not modified";

// Railway can start a single service just before creating the GitHub deployment.
// Require a previous push on this SHA and an unambiguous new instance lifecycle.
// Historical records establish prior activity only, never a current success or skip.
function isolatedRedeploy(deployment, notification, statuses, attempts) {
  const started = Date.parse(deployment.created_at);
  const earliest = started - 60_000;
  const relevant = record => Date.parse(record.created_at) >= earliest &&
    record.created_at <= notification.created_at;
  const candidates = attempts.filter(attempt => attempt.creator?.login === railway && relevant(attempt));
  if (candidates.length !== 1 || candidates[0].id !== deployment.id) return;

  const current = statuses.filter(status => relevant(status) &&
    (status.creator?.login === railway || status.target_url?.startsWith(project)));
  if (current.length !== 2) return;
  const [done, pending] = current; // newest first
  if (done.creator?.login !== railway || pending.creator?.login !== railway ||
      done.state !== "success" || done.description === watchPathSkip || pending.state !== "pending" ||
      pending.target_url !== done.target_url || done.created_at < deployment.created_at ||
      pending.created_at > done.created_at || Date.parse(pending.created_at) > started + 60_000) return;

  const url = URL.parse(done.target_url);
  if (!url || url.searchParams.get("environmentId") !== deployment.payload.environmentId ||
      !url.searchParams.get("id")) return;
  const active = Object.entries(serviceIds).find(([, id]) => url.origin + url.pathname === project + id);
  if (!active) return;

  for (const id of Object.values(serviceIds)) {
    const target = project + id;
    const prior = statuses.find(status => status.creator?.login === railway &&
      Date.parse(status.created_at) < earliest && status.target_url?.split("?")[0] === target);
    if (prior?.state !== "success") return;
    if (prior.target_url === target && prior.description === watchPathSkip) continue;
    const params = new URL(prior.target_url).searchParams;
    if (params.get("environmentId") !== deployment.payload.environmentId ||
        !params.get("id") || params.get("id") === url.searchParams.get("id")) return;
  }
  return { [active[0]]: url.searchParams.get("id") };
}

export function deploymentInstances(deployment, notification, statuses, attempts) {
  const isolated = isolatedRedeploy(deployment, notification, statuses, attempts);
  if (isolated) return isolated;
  const deployed = {};
  for (const [service, id] of Object.entries(serviceIds)) {
    const target = project + id;
    // GitHub returns newest first. Ignore statuses written after the event, including replays.
    const record = statuses.find(status => {
      if (status.creator?.login !== railway || status.created_at > notification.created_at) return false;
      const url = URL.parse(status.target_url);
      if (!url || url.origin + url.pathname !== target) return false;
      if (url.searchParams.get("environmentId") === deployment.payload.environmentId)
        return status.created_at >= deployment.created_at;
      // A bare watch-path skip can precede deployment creation by seconds.
      if (url.href !== target || status.description !== watchPathSkip) return false;
      const contemporaries = attempts.filter(attempt => attempt.creator?.login === railway &&
        Math.abs(Date.parse(attempt.created_at) - Date.parse(status.created_at)) <= 60_000);
      return contemporaries.length === 1 && contemporaries[0].id === deployment.id;
    });
    if (record?.state !== "success") throw new Error(`Missing successful Railway evidence for ${service}.`);
    if (record.description === watchPathSkip && record.target_url === target) continue;
    const instance = new URL(record.target_url).searchParams.get("id");
    if (!instance) throw new Error(`Missing Railway deployment ID for ${service}.`);
    // A scoped watch-path skip has an instance ID even though the service did not deploy.
    if (record.description === watchPathSkip) continue;
    deployed[service] = instance;
  }
  if (!Object.keys(deployed).length) throw new Error("No services deployed for this success notification.");
  return deployed;
}

// GitHub records step names and conclusions together. Give the actual smoke step a
// stable identity across success notifications for the same Railway attempt.
export function smokeStepName(deployment, notification, history, instances) {
  const index = history.findIndex(status => status.id === notification.id);
  if (index < 0) return;
  let first = history[index];
  for (const status of history.slice(index + 1)) {
    if (status.state !== "success" || status.creator?.login !== railway) break;
    first = status;
  }
  const identity = [deployment.payload.environmentId, deployment.id, deployment.sha,
    first.id, instances.web ?? null, instances.api ?? null];
  const digest = createHash("sha256").update(JSON.stringify(identity)).digest("hex");
  return `Check live deployment (${digest})`;
}

export async function previousSmokeRun(deployment, name, currentRunId, api) {
  const query = new URLSearchParams({ event: "deployment_status", head_sha: deployment.sha,
    created: `>=${deployment.created_at}`, per_page: "100" });
  const pages = await api(`actions/workflows/beta-smoke.yml/runs?${query}`);
  for (const run of pages.flatMap(page => page.workflow_runs)) {
    if (run.id === currentRunId || run.event !== "deployment_status" || run.head_sha !== deployment.sha ||
        run.status !== "completed" || !["success", "failure"].includes(run.conclusion)) continue;
    const jobs = await api(`actions/runs/${run.id}/jobs?per_page=100`);
    if (jobs.flatMap(page => page.jobs).some(job =>
      job.status === "completed" && job.conclusion === run.conclusion &&
      job.steps?.some(step => step.name === name && step.conclusion === run.conclusion)
    )) return run;
  }
}

export async function supersedingDeployment(event, { api, history, liveCommit, services = ["web"] }) {
  const { deployment, deployment_status: notification } = event;
  // GitHub returns newest first. Anchor at this event, even during a replay.
  const index = history.findIndex((status) => status.id === notification.id);
  if (index < 0) return;
  const previous = history[index + 1];
  if (previous?.state !== "success" || previous.creator.login !== railway) return;

  for (const service of services) {
    const newer = await successfulReplacement(deployment, notification, previous, await liveCommit(service), api);
    if (newer) return newer;
  }
}

async function successfulReplacement(deployment, notification, previous, sha, api) {
  if (!/^[a-f0-9]{40}$/.test(sha ?? "") || sha === deployment.sha) return;
  const query = new URLSearchParams({ sha, environment: deployment.environment, per_page: "100" });
  const candidates = await api(`deployments?${query}`);
  const newer = candidates.find((candidate) =>
    candidate.sha === sha &&
    candidate.creator.login === railway &&
    candidate.environment === deployment.environment &&
    candidate.payload?.environmentId === deployment.payload.environmentId &&
    candidate.created_at > deployment.created_at &&
    candidate.created_at <= notification.created_at
  );
  if (!newer) return;

  const statuses = await api(`deployments/${newer.id}/statuses?per_page=100`);
  const atNotification = lastStatusBefore(statuses, notification);
  if (atNotification?.state === "success" && atNotification.creator.login === railway &&
      atNotification.created_at > previous.created_at) return newer;
}

function lastStatusBefore(statuses, notification) {
  for (const status of statuses) {
    if (status.created_at < notification.created_at) return status;
    if (status.created_at > notification.created_at) continue;
    // GitHub timestamps have second precision. Railway can post the old success
    // and then mark the live replacement inactive within that same second.
    if (!Number.isSafeInteger(status.id) || !Number.isSafeInteger(notification.id)) return;
    if (status.id === notification.id) return;
    if (status.id < notification.id) return status;
  }
}

async function classifyEvent() {
  const event = JSON.parse(await readFile(process.env.GITHUB_EVENT_PATH, "utf8"));
  const api = path => JSON.parse(execFileSync("gh", [
    "api", "--paginate", "--slurp", `repos/${process.env.GITHUB_REPOSITORY}/${path}`,
  ], { encoding: "utf8", timeout: 20000 })).flat();
  const { deployment, deployment_status: notification } = event;
  const instances = deploymentInstances(deployment, notification,
    api(`commits/${deployment.sha}/statuses?per_page=100`),
    api(`deployments?sha=${deployment.sha}&per_page=100`));
  const services = Object.keys(instances);
  const selection = `Railway deployed: ${services.join(", ")}. Expected commit: ${deployment.sha}.`;
  console.log(selection);
  await appendFile(process.env.GITHUB_STEP_SUMMARY, selection + "\n");
  await appendFile(process.env.GITHUB_OUTPUT, `services=${services.length === 2 ? "both" : services[0]}\n`);
  let history;
  try {
    history = api(`deployments/${deployment.id}/statuses?per_page=100`);
  } catch {
    console.warn("Deployment status history is unavailable. Running the strict smoke check.");
    return;
  }
  const stepName = smokeStepName(deployment, notification, history, instances);
  if (stepName) await appendFile(process.env.GITHUB_OUTPUT, `step_name=${stepName}\n`);
  let prior;
  if (stepName && process.env.GITHUB_RUN_ATTEMPT === "1") {
    try {
      prior = await previousSmokeRun(deployment, stepName, Number(process.env.GITHUB_RUN_ID), api);
    } catch {
      console.warn("Could not confirm an earlier smoke result for this attempt.");
    }
  }
  let newer;
  try {
    if (prior?.conclusion !== "success") newer = await supersedingDeployment(event, {
      api, history, services,
      liveCommit: async service => {
        const origin = service === "api" ? process.env.DEPLOYMENT_API_ORIGIN : process.env.DEPLOYMENT_ORIGIN;
        const response = await fetch(new URL("/health", origin), {
          redirect: "error", signal: AbortSignal.timeout(10000),
        });
        await response.body?.cancel();
        return response.ok ? response.headers.get("x-curateds-commit") : null;
      },
    });
  } catch {
    console.warn("Could not confirm a superseded notification. Running the strict smoke check.");
  }
  if (newer) {
    const message = `Smoke skipped for repeated Railway status ${notification.id} on deployment ${deployment.id} (${deployment.sha}). ${deployment.environment} serves newer successful deployment ${newer.id} (${newer.sha}).`;
    console.log(message);
    await appendFile(process.env.GITHUB_STEP_SUMMARY, message + "\n");
    await appendFile(process.env.GITHUB_OUTPUT, "skip=true\n");
    return;
  }
  if (prior) {
    const url = `${process.env.GITHUB_SERVER_URL}/${process.env.GITHUB_REPOSITORY}/actions/runs/${prior.id}`;
    const message = `Repeated Railway success for deployment ${deployment.id}. The live suite already finished with ${prior.conclusion}: ${url}`;
    console.log(message);
    await appendFile(process.env.GITHUB_STEP_SUMMARY, message + "\n");
    if (prior.conclusion === "failure") throw new Error("The earlier smoke check failed. Re-run the workflow to retry.");
    await appendFile(process.env.GITHUB_OUTPUT, "skip=true\n");
    return;
  }
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await classifyEvent();
}
