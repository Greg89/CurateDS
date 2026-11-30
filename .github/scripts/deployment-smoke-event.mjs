import { execFileSync } from "node:child_process";
import { appendFile, readFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";

const railway = "railway-app[bot]";

export async function supersedingDeployment(event, { api, liveCommit }) {
  const { deployment, deployment_status: notification } = event;
  const history = await api(`deployments/${deployment.id}/statuses?per_page=100`);
  // GitHub returns newest first. Anchor at this event, even during a replay.
  const index = history.findIndex((status) => status.id === notification.id);
  if (index < 0) return;
  const previous = history[index + 1];
  if (previous?.state !== "success" || previous.creator.login !== railway) return;

  const sha = await liveCommit();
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
  const atNotification = statuses.find((status) => status.created_at <= notification.created_at);
  if (atNotification?.state === "success" && atNotification.creator.login === railway &&
      atNotification.created_at > previous.created_at) return newer;
}

async function classifyEvent() {
  const event = JSON.parse(await readFile(process.env.GITHUB_EVENT_PATH, "utf8"));
  let newer;
  try {
    newer = await supersedingDeployment(event, {
      api: (path) => JSON.parse(execFileSync("gh", [
        "api", `repos/${process.env.GITHUB_REPOSITORY}/${path}`,
      ], { encoding: "utf8", timeout: 15000 })),
      liveCommit: async () => {
        const response = await fetch(new URL("/health", process.env.DEPLOYMENT_ORIGIN), {
          method: "HEAD", redirect: "error", signal: AbortSignal.timeout(10000),
        });
        return response.ok ? response.headers.get("x-curateds-commit") : null;
      },
    });
  } catch {
    console.warn("Could not confirm a superseded notification. Running the strict smoke check.");
  }
  if (newer) {
    const { deployment, deployment_status: status } = event;
    const message = `Smoke skipped for repeated Railway status ${status.id} on deployment ${deployment.id} (${deployment.sha}). ${deployment.environment} serves newer successful deployment ${newer.id} (${newer.sha}).`;
    console.log(message);
    await appendFile(process.env.GITHUB_STEP_SUMMARY, message + "\n");
    await appendFile(process.env.GITHUB_OUTPUT, "superseded=true\n");
  }
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await classifyEvent();
}
