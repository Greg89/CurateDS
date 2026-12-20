import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { join } from "node:path";
import test from "node:test";
import { promisify } from "node:util";

const run = promisify(execFile);
const snapshot = await readFile(new URL("../src/lib/generated/collections.openapi.json", import.meta.url), "utf8");
const types = await readFile(new URL("../src/lib/generated/api.d.ts", import.meta.url), "utf8");

async function fixture(t, respond) {
  // Keep the temporary CLI within the workspace for package resolution.
  const root = await mkdtemp(join(import.meta.dirname, ".contracts-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const cli = join(root, "scripts/generate-contracts.mjs");
  const generated = join(root, "src/lib/generated");
  await mkdir(join(root, "scripts"));
  await mkdir(generated, { recursive: true });
  await copyFile(new URL("generate-contracts.mjs", import.meta.url), cli);
  const jsonPath = join(generated, "collections.openapi.json");
  const typePath = join(generated, "api.d.ts");
  await writeFile(jsonPath, "original snapshot");
  await writeFile(typePath, "original types");

  const server = createServer(respond);
  await new Promise((resolve, reject) => server.once("error", reject).listen(0, "127.0.0.1", resolve));
  t.after(() => server.close());
  return {
    url: `http://127.0.0.1:${server.address().port}/openapi/v1.json`,
    generate: (...args) => run(process.execPath, [cli, ...args]),
    importDocument: async (text) => {
      const file = join(root, "reviewed.json");
      await writeFile(file, text);
      return run(process.execPath, [cli, "--from-file", file]);
    },
    files: () => Promise.all([readFile(jsonPath, "utf8"), readFile(typePath, "utf8")]),
  };
}

test("only an explicit file import refreshes the snapshot", async (t) => {
  const f = await fixture(t, (_, res) => res.end(snapshot));
  await assert.rejects(f.generate(f.url), /snapshot differs/);
  assert.deepEqual(await f.files(), ["original snapshot", "original types"]);
  await f.importDocument(snapshot);
  await f.generate(f.url);
  const [json, declarations] = await f.files();
  assert.deepEqual(JSON.parse(json), JSON.parse(snapshot));
  assert.equal(declarations, types.replaceAll("\r\n", "\n"));
  await f.generate();
  await f.generate("--check");
  assert.deepEqual(await f.files(), [json, declarations]);
});

test("reject other sources before fetching and never follow redirects", async (t) => {
  const requests = [];
  const f = await fixture(t, (req, res) => {
    requests.push(req.url);
    if (req.url === "/openapi/v1.json") res.writeHead(302, { Location: "/other" }).end();
    else res.end(snapshot);
  });
  for (const url of [f.url + "?extra=1", "https://example.invalid/openapi/v1.json", f.url.replace("http://", "http://user@")]) {
    await assert.rejects(f.generate(url), /local OpenAPI/);
  }
  assert.deepEqual(requests, []);
  await assert.rejects(f.generate(f.url));
  assert.deepEqual(requests, ["/openapi/v1.json"]);
  assert.deepEqual(await f.files(), ["original snapshot", "original types"]);
});

test("invalid metadata or schema references leave both files untouched", async (t) => {
  let input;
  const f = await fixture(t, (_, res) => res.end(JSON.stringify(input)));
  for (const change of [
    (doc) => { doc.openapi = "invalid"; },
    (doc) => { delete doc.paths["/collections"].get.responses; },
    (doc) => { doc.components.schemas.CollectionResponse = { $ref: "other.json" }; },
  ]) {
    input = JSON.parse(snapshot);
    change(input);
    await assert.rejects(f.importDocument(JSON.stringify(input)));
    assert.deepEqual(await f.files(), ["original snapshot", "original types"]);
  }
});
