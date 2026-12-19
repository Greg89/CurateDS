import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";

function run(command, args, env) {
  if (command === "npm") {
    // npm.cmd needs a shell on Windows. Invoke npm's JS entry point directly.
    command = process.execPath;
    args = [process.env.npm_execpath, ...args];
  }
  const capture = command === "docker" && ["port", "ps"].includes(args[0]);
  return execFileSync(command, args, {
    env, encoding: "utf8", stdio: ["ignore", capture ? "pipe" : "inherit", "inherit"],
  })?.trim();
}

export function preflight(mode, execute = run, inherited = process.env) {
  if (!["full", "quick"].includes(mode)) throw new Error("Expected full or quick");
  const env = Object.fromEntries(Object.entries(inherited).filter(([key]) =>
    !/^(CURATEDS_TEST_|PLAYWRIGHT_DOCKER_IMAGE$|PLAYWRIGHT_CHANNEL$)/i.test(key)
  ));
  const docker = (...args) => execute("docker", args, env);
  const test = ["test", "CurateDS.sln", "--verbosity", "minimal"];
  const name = "curateds-preflight-" + randomUUID();

  if (mode === "quick") {
    console.log("Partial verification: SQLite, no deployment-image browser tests.");
    execute("dotnet", test, env);
  } else {
    const password = randomUUID();
    docker("run", "--detach", "--rm", "--name", name, "--publish", "127.0.0.1::5432",
      "--env", "POSTGRES_PASSWORD=" + password, "postgres:17-alpine");
    try {
      const port = /^127\.0\.0\.1:(\d+)$/.exec(docker("port", name, "5432/tcp"))?.[1];
      if (!port) throw new Error("Expected a loopback PostgreSQL port");
      docker("exec", name, "sh", "-ec",
        'for i in $(seq 60); do pg_isready -q -h 127.0.0.1 -U postgres && exit 0; sleep 1; done; exit 1');
      execute("dotnet", test, {
        ...env,
        CURATEDS_TEST_POSTGRES: `Host=127.0.0.1;Port=${port};Username=postgres;Password=${password};Database=postgres`,
      });
    } finally {
      docker("stop", name);
    }
  }

  execute("npm", ["run", "check:web"], env);
  if (mode === "full") {
    docker("build", "-f", "apps/web/Dockerfile", "-t", name, ".");
    try {
      execute("npm", ["run", "test:e2e"], { ...env, PLAYWRIGHT_DOCKER_IMAGE: name });
    } finally {
      // Next builds can clear Playwright's .next marker before Windows teardown.
      // Match only this run's UUID, even when Docker reused a cached image.
      const fixture = docker("ps", "-q", "--filter", "label=curateds.browser-image=" + name);
      if (fixture) docker("stop", fixture);
      docker("image", "rm", name);
    }
  }
}

if (import.meta.main) preflight(process.argv[2]);
