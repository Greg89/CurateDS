import { readFile, writeFile } from "node:fs/promises";
import openapiTS, { astToString } from "openapi-typescript";
import { z } from "zod";

// Only compare with the development API's local document, never a redirect target.
function localOpenApi(source) {
  const url = new URL(source);
  if (
    !["http:", "https:"].includes(url.protocol) ||
    !["localhost", "127.0.0.1", "[::1]"].includes(url.hostname) ||
    url.username || url.password || url.search || url.hash ||
    url.pathname !== "/openapi/v1.json"
  ) {
    throw new Error("Expected the local OpenAPI endpoint at /openapi/v1.json");
  }
  return url;
}

const jsonObject = z.record(z.string(), z.unknown());
const responses = z.record(z.string(), jsonObject);
const operation = jsonObject.refine(
  (value) => responses.safeParse(value.responses).success &&
    Object.keys(value.responses).length > 0,
  "Expected operation responses",
);
const apiDocument = z.object({
  openapi: z.string().regex(/^3\.[01]\.\d+$/),
  info: z.object({ title: z.string().min(1), version: z.string().min(1) }),
  paths: z.record(z.string(), jsonObject),
  components: z.object({ schemas: z.record(z.string(), jsonObject) }),
});

// Keep only the operations consumed by the collection workspace.
const snapshot = new URL(
  "../src/lib/generated/collections.openapi.json",
  import.meta.url,
);
function selectContract(input) {
  const full = apiDocument.parse(input);
  const path = Object.keys(full.paths).find(
    (entry) => entry.replace(/\/$/, "") === "/collections",
  );
  if (!path || !full.paths[path].get)
    throw new Error("Collection list operation missing from OpenAPI.");
  const document = {
    openapi: full.openapi,
    info: full.info,
    paths: {},
    components: { schemas: {} },
  };
  for (const [pattern, methods] of [
    ["/collections", ["get", "post"]],
    ["/collections/{collectionId}", ["put"]],
    ["/collections/{collectionId}/vocabulary", ["put"]],
    ["/collections/{collectionId}/presentation", ["get", "put"]],
    ["/collections/{collectionId}/showcase-settings", ["get", "put"]],
    ["/collections/{collectionId}/publication", ["get", "put", "delete"]],
    ["/collections/{collectionId}/publication/previews", ["post"]],
    ["/collections/{collectionId}/publication/previews/{token}", ["get"]],
    [
      "/collections/{collectionId}/publication/previews/{token}/media/{asset}",
      ["get", "head"],
    ],
    ["/showcases/{slug}", ["get", "head"]],
    ["/showcases/{slug}/revisions/{revision}", ["get", "head"]],
    ["/showcases/{slug}/media/{revision}/{asset}", ["get", "head"]],
    ["/collections/{collectionId}/summary", ["get"]],
    ["/collections/{collectionId}/insights", ["get"]],
    ["/collections/{collectionId}/activity", ["get"]],
    ["/collections/{collectionId}/saved-views", ["get", "post"]],
    ["/collections/{collectionId}/saved-views/{viewId}", ["delete"]],
    ["/collections/{collectionId}/items", ["get", "post"]],
    ["/collections/{collectionId}/items/{itemId}", ["get", "put", "delete"]],
    ["/collections/{collectionId}/attribute-definitions", ["get", "post"]],
    [
      "/collections/{collectionId}/attribute-definitions/{attributeDefinitionId}",
      ["put", "delete"],
    ],
    ["/collections/{collectionId}/item-types", ["get"]],
    ["/tags", ["get"]],
    ["/locations", ["get"]],
    ["/collections/{collectionId}/items/{itemId}/media", ["post"]],
    [
      "/collections/{collectionId}/items/{itemId}/media/{mediaAssetId}/content",
      ["get"],
    ],
    [
      "/collections/{collectionId}/items/{itemId}/media/{mediaAssetId}",
      ["delete"],
    ],
    [
      "/collections/{collectionId}/items/{itemId}/media/{mediaAssetId}/primary",
      ["put"],
    ],
  ]) {
    const key = Object.keys(full.paths).find(
      (entry) => entry.replace(/\/$/, "") === pattern,
    );
    if (!key) throw new Error(`Missing API path: ${pattern}`);
    document.paths[key] = {};
    for (const method of methods) {
      if (!full.paths[key][method])
        throw new Error(`Missing ${method} ${pattern}`);
      document.paths[key][method] = operation.parse(full.paths[key][method]);
    }
  }
  const visited = new Set();
  function collect(value) {
    if (!value || typeof value !== "object") return;
    if (Object.hasOwn(value, "$ref")) {
      const prefix = "#/components/schemas/";
      if (typeof value.$ref !== "string" || !value.$ref.startsWith(prefix))
        throw new Error(`Unsupported component reference: ${value.$ref}`);
      const name = value.$ref.slice(prefix.length);
      if (!Object.hasOwn(full.components.schemas, name) || name === "__proto__")
        throw new Error(`Missing schema: ${name}`);
      if (!visited.has(name)) {
        visited.add(name);
        const schema = full.components.schemas[name];
        document.components.schemas[name] = schema;
        collect(schema);
      }
    }
    Object.values(value).forEach(collect);
  }
  collect(document.paths);
  if (!document.components.schemas.CollectionResponse)
    throw new Error("CollectionResponse metadata is missing.");
  return document;
}

const output = new URL("../src/lib/generated/api.d.ts", import.meta.url);
const [mode, file, ...extra] = process.argv.slice(2);
if (extra.length || (mode === "--from-file" ? !file : file !== undefined)) {
  throw new Error("Expected --check, --from-file <path>, a local OpenAPI URL or no arguments");
}

if (mode && mode !== "--check" && mode !== "--from-file") {
  // A network response is only ever compared, never generated into the workspace.
  const response = await fetch(localOpenApi(mode), { redirect: "error" });
  if (!response.ok)
    throw new Error(`OpenAPI request failed: ${response.status}`);
  const live = selectContract(await response.json());
  const current = await readFile(snapshot, "utf8");
  if (current.replaceAll("\r\n", "\n") !== JSON.stringify(live, null, 2) + "\n")
    throw new Error("Contract snapshot differs. Review the API document and import it with --from-file.");
} else {
  const document = file
    ? selectContract(JSON.parse(await readFile(file, "utf8")))
    : JSON.parse(await readFile(snapshot, "utf8"));
  const types = astToString(await openapiTS(document));
  if (mode === "--check") {
    const current = await readFile(output, "utf8");
    if (current.replaceAll("\r\n", "\n") !== types) {
      throw new Error("Stale API types. Run npm run contracts --workspace @curateds/web");
    }
  } else {
    if (file) await writeFile(snapshot, JSON.stringify(document, null, 2) + "\n");
    await writeFile(output, types);
  }
}
