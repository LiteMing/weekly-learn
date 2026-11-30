import { build } from "esbuild";
import { spawn } from "node:child_process";
import { resolve } from "node:path";
import { mkdirSync } from "node:fs";
const out = "artifacts/u3-preview/local-api.mjs";
mkdirSync("artifacts/u3-preview", { recursive: true });
await build({
  entryPoints: ["scripts/local-preview-entry.ts"],
  bundle: true,
  platform: "node",
  format: "esm",
  target: "node22",
  packages: "external",
  outfile: out,
});
const env = {
  ...process.env,
  API_PORT: process.env.API_PORT || "18090",
  VITE_PORT: process.env.VITE_PORT || "5176",
};
const api = spawn(process.execPath, [out], {
  env,
  stdio: "inherit",
  windowsHide: true,
});
const web = spawn(
  process.execPath,
  [
    resolve("node_modules/vite/bin/vite.js"),
    "--host",
    process.env.PREVIEW_HOST || "127.0.0.1",
  ],
  { env, stdio: "inherit", windowsHide: true },
);
let stopping = false;
function stop(code = 0) {
  if (stopping) return;
  stopping = true;
  api.kill();
  web.kill();
  process.exit(code);
}
process.on("SIGINT", () => stop());
process.on("SIGTERM", () => stop());
api.on("exit", (code) => stop(code || 0));
web.on("exit", (code) => stop(code || 0));
