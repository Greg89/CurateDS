import { parseArgs } from "node:util";
import { pathToFileURL } from "node:url";
import { setTimeout as delay } from "node:timers/promises";

class SmokeFailure extends Error {}
class TransientFailure extends SmokeFailure {}

function assert(value, message) {
  if (!value) throw new SmokeFailure(message);
}
function checkedOrigin(value) {
  const url = new URL(value);
  assert(
    !url.username &&
      !url.password &&
      url.pathname === "/" &&
      !url.search &&
      !url.hash &&
      (url.protocol === "https:" ||
        (url.protocol === "http:" &&
          ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname))),
    "Use an exact HTTPS origin or loopback HTTP.",
  );
  return url.origin;
}

export async function checkDeployment(
  value,
  { fetcher = fetch, log = console.log, expectedCommit, apiOrigin, expectedApiCommit, waitForReady = false, sleep = delay } = {},
) {
  const origin = checkedOrigin(value);
  assert(expectedApiCommit === undefined || apiOrigin, "An API origin is required to check the API commit.");
  const api = expectedApiCommit === undefined ? undefined : checkedOrigin(apiOrigin);
  const get = async (path, label = path, base = origin) => {
    try {
      return await fetcher(base + path, {
        redirect: "manual", signal: AbortSignal.timeout(15000),
      });
    } catch (error) {
      // Never print raw fetch errors, which may include URLs or other request details.
      const code = error?.cause?.code;
      const timeout = error?.name === "TimeoutError" || error?.name === "AbortError";
      const temporaryCodes = ["ECONNRESET", "ECONNREFUSED", "EAI_AGAIN", "ENOTFOUND",
        "ETIMEDOUT", "UND_ERR_CONNECT_TIMEOUT", "UND_ERR_HEADERS_TIMEOUT", "UND_ERR_SOCKET"];
      if (timeout || temporaryCodes.includes(code) || (error instanceof TypeError && !code)) {
        const reason = timeout ? "timeout" : code ?? "network error";
        throw new TransientFailure(`GET ${label} failed (${reason}).`);
      }
      throw new SmokeFailure(`GET ${label} failed before an HTTP response.`);
    }
  };
  assert(
    [expectedCommit, expectedApiCommit].every(sha => sha === undefined || /^[a-f0-9]{40}$/.test(sha)),
    "Expected commit must be a full lowercase Git SHA.",
  );
  const healthResponse = async (service, base, phase) => {
    const response = await get("/health", `${service} /health`, base);
    assert(!response.headers.has("set-cookie"), "Readiness changed an account session.");
    if (response.status !== 200) {
      await response.body?.cancel();
      const message = `${service} /health returned HTTP ${response.status} ${phase}.`;
      if ([502, 503, 504].includes(response.status)) throw new TransientFailure(message);
      throw new SmokeFailure(message);
    }
    return response;
  };
  const verifyCommit = (service, response, expected, phase) => {
    const actual = response.headers.get("x-curateds-commit");
    const valid = /^[a-f0-9]{40}$/.test(actual ?? "");
    log(`${service} deployment commit ${phase}: expected ${expected}, observed ${valid ? actual : "missing or invalid"}.`);
    assert(valid, `${service} /health returned a missing or invalid deployment commit.`);
    if (actual !== expected) throw new TransientFailure(`${service} deployment commit differs from the expected SHA.`);
  };
  const checkHealth = async (phase) => {
    const response = await healthResponse("Web", origin, phase);
    let payload;
    try {
      payload = await response.json();
    } catch (error) {
      if (error instanceof SyntaxError) throw new SmokeFailure("GET /health returned invalid JSON.");
      throw new TransientFailure("GET /health response body could not be read.");
    }
    assert(payload?.application === "curateds-web-v2", "GET /health returned an unexpected application.");
    if (expectedCommit !== undefined) verifyCommit("Web", response, expectedCommit, phase);
    if (api) {
      const apiHealth = await healthResponse("API", api, phase);
      await apiHealth.body?.cancel();
      verifyCommit("API", apiHealth, expectedApiCommit, phase);
    }
  };

  const attempts = waitForReady ? 6 : 1;
  for (let attempt = 1; attempt <= attempts; attempt++) {
    try {
      await checkHealth("before smoke");
      break;
    } catch (error) {
      if (!(error instanceof TransientFailure) || attempt === attempts) throw error;
      log(`Readiness attempt ${attempt}/${attempts}: ${error.message} Retrying in 5s.`);
      await sleep(5000);
    }
  }
  log("PASS: Web readiness and API connectivity.");
  const home = await get("/");
  assert(home.status === 200, "Landing page failed.");
  const html = await home.text();
  assert(
    html.includes("/auth/login?returnTo=") && html.includes("CurateDS"),
    "Web sign-in entry is missing.",
  );
  const scripts = [...html.matchAll(/<script[^>]*src="([^"]+)"/g)].map(
    (match) => new URL(match[1].replaceAll("&amp;", "&"), origin),
  );
  assert(
    scripts.some((script) => script.pathname.startsWith("/_next/")),
    "Web client assets are missing.",
  );
  for (const script of scripts) {
    assert(script.origin === origin, "Unexpected script origin.");
    const asset = await get(script.pathname + script.search, "client JavaScript");
    assert(
      asset.status === 200 &&
        /javascript/.test(asset.headers.get("content-type") ?? ""),
      "Client JavaScript is unavailable.",
    );
    await asset.body?.cancel();
  }
  log("PASS: landing page and client JavaScript.");
  const denied = await get("/api/collections");
  assert(
    denied.status === 401,
    "Anonymous collection API access did not fail closed.",
  );
  await denied.body?.cancel();
  const protectedPage = await get("/collections");
  assert(
    protectedPage.status === 307 &&
      new URL(protectedPage.headers.get("location"), origin).pathname ===
        "/auth/login",
    "Protected page did not require sign-in.",
  );
  await protectedPage.body?.cancel();
  const login = await get("/auth/login?returnTo=%2Fcollections", "/auth/login");
  assert([302, 307].includes(login.status), "Login redirect failed.");
  const authorize = new URL(login.headers.get("location"));
  assert(
    authorize.protocol === "https:" &&
      authorize.searchParams.get("redirect_uri") ===
        origin + "/auth/callback" &&
      authorize.searchParams.get("code_challenge_method") === "S256",
    "Auth0 callback origin or PKCE is incorrect.",
  );
  await login.body?.cancel();
  log("PASS: anonymous denial, login redirect, callback origin, and PKCE.");
  const missing = await get("/showcase/cutover-missing-" + crypto.randomUUID(), "missing public showcase");
  assert(
    missing.status === 404 &&
      /no-store/.test(missing.headers.get("cache-control") ?? "") &&
      !missing.headers.has("set-cookie"),
    "Missing public showcase boundary failed.",
  );
  assert(
    !(await missing.text()).includes('property="og:image"'),
    "Missing showcase leaked social metadata.",
  );
  const css = await get("/showcase.css");
  assert(
    css.status === 200 &&
      /text\/css/.test(css.headers.get("content-type") ?? ""),
    "Showcase stylesheet failed.",
  );
  await css.body?.cancel();
  log("PASS: public error boundary and stylesheet.");
  if (expectedCommit !== undefined || expectedApiCommit !== undefined) {
    await checkHealth("after smoke");
  }
  log(
    "Read-only deployment smoke passed. Live sign-in, owner workflows, storage privacy, and publication lifecycle require separate acceptance.",
  );
}
if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  try {
    const { values } = parseArgs({
      options: {
        origin: { type: "string" }, "expected-commit": { type: "string" },
        "api-origin": { type: "string" }, "expected-api-commit": { type: "string" },
        "wait-for-ready": { type: "boolean", default: false },
      },
    });
    await checkDeployment(values.origin, {
      apiOrigin: values["api-origin"], expectedApiCommit: values["expected-api-commit"],
      expectedCommit: values["expected-commit"], waitForReady: values["wait-for-ready"],
    });
  } catch (error) {
    console.error(`FAIL: ${error instanceof SmokeFailure ? error.message : "Could not complete the deployment check."}`);
    process.exitCode = 1;
  }
}
