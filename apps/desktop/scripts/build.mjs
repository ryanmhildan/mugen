// Builds everything the desktop app loads into apps/desktop/out:
//   main.cjs      Electron main process, with the updater
//   preload.cjs   the bridge the page gets as window.mugenDesktop
//   server/       the Mugen server, bundled into one ES module
//   web/          the built web app
//   icon.png      rendered from the logo
// `--main-only` builds just main.cjs (for `npm run dev`, which uses Vite).
import { build } from "esbuild";
import { execSync } from "node:child_process";
import { cpSync, mkdirSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const desktop = join(dirname(fileURLToPath(import.meta.url)), "..");
const root = join(desktop, "..", "..");
const out = join(desktop, "out");
const mainOnly = process.argv.includes("--main-only");

if (!mainOnly) rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });

await build({
  entryPoints: [join(desktop, "src", "main.ts")],
  outfile: join(out, "main.cjs"),
  bundle: true,
  platform: "node",
  format: "cjs",
  target: "node24",
  external: ["electron"],
  logLevel: "warning",
});
await build({
  entryPoints: [join(desktop, "src", "preload.ts")],
  outfile: join(out, "preload.cjs"),
  bundle: true,
  platform: "node",
  format: "cjs",
  target: "node24",
  external: ["electron"],
  logLevel: "warning",
});
if (mainOnly) process.exit(0);

await build({
  entryPoints: [join(root, "apps", "server", "src", "index.ts")],
  outfile: join(out, "server", "index.mjs"),
  bundle: true,
  platform: "node",
  format: "esm",
  target: "node24",
  // ws loads these native speed-ups only when they are installed.
  external: ["bufferutil", "utf-8-validate"],
  // CommonJS packages inside an ES module bundle still call require().
  banner: { js: "import { createRequire as __mugenRequire } from 'node:module'; const require = __mugenRequire(import.meta.url);" },
  logLevel: "warning",
});

execSync("npm run build -w @mugen/web", { cwd: root, stdio: "inherit" });
cpSync(join(root, "apps", "web", "dist"), join(out, "web"), { recursive: true });

// Ubuntu 24.04 and newer refuse Chromium's sandbox to an Electron from npm (its
// helper is not setuid root); rendering our own SVG doesn't need it.
// icon.cjs reads its last two arguments, so the switch goes first.
const noSandbox = process.platform === "linux" ? "--no-sandbox " : "";
execSync(`npx electron ${noSandbox}"${join(desktop, "scripts", "icon.cjs")}" "${join(root, "apps", "web", "public", "favicon.svg")}" "${join(out, "icon.png")}"`, {
  cwd: desktop,
  stdio: "inherit",
});
console.log("Desktop build ready in apps/desktop/out");
