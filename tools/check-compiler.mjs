import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { relative, sep } from "node:path";

export function verifyCompiler({ requested, lockedRange, lockedVersion, installed, cli }, checkPeers) {
  if (!requested || requested !== lockedRange) {
    throw new Error(`TypeScript workspace range ${requested} differs from lockfile ${lockedRange}`);
  }
  if (!installed || installed !== lockedVersion || cli !== `Version ${installed}`) {
    throw new Error(`TypeScript compiler version mismatch: lock=${lockedVersion}, package=${installed}, tsc=${cli}`);
  }
  checkPeers();
}

if (import.meta.main) {
  // Run from the root npm script. Resolve the compiler as the web workspace does,
  // including installations where npm hoists it to the root.
  const web = createRequire(new URL("../apps/web/package.json", import.meta.url));
  const manifest = web("./package.json");
  const compiler = web.resolve("typescript/package.json");
  const key = relative(process.cwd(), compiler).split(sep).slice(0, -1).join("/");
  const { packages } = JSON.parse(readFileSync("package-lock.json", "utf8"));
  const npm = (...args) => execFileSync(process.execPath, [process.env.npm_execpath, ...args], {
    encoding: "utf8", stdio: ["ignore", "pipe", "inherit"],
  }).trim();

  verifyCompiler({
    requested: manifest.devDependencies.typescript,
    lockedRange: packages["apps/web"].devDependencies.typescript,
    lockedVersion: packages[key]?.version,
    installed: web(compiler).version,
    cli: npm("run", "typecheck", "--workspace", manifest.name, "--silent", "--", "--version"),
  }, () => npm("ls", "typescript", "--all"));
  console.log(`Verified web TypeScript ${web(compiler).version} and its dependency graph.`);
}
