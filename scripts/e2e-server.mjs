import { spawn, execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { writeFileSync } from "node:fs";
const root = fileURLToPath(new URL("../", import.meta.url));
const persist = `.wrangler/e2e-${Date.now()}`;
const env = {
  ...process.env,
  WRANGLER_PERSIST_TO: persist,
  API_PORT: "8790",
  VITE_PORT: "5175",
};
execFileSync(process.execPath, ["scripts/setup.mjs"], {
  cwd: root,
  env,
  stdio: "inherit",
});
writeFileSync(
  new URL("../.wrangler/e2e-active.json", import.meta.url),
  JSON.stringify({ persist }),
);
const api = spawn(
  process.execPath,
  [
    "node_modules/wrangler/bin/wrangler.js",
    "pages",
    "dev",
    "public",
    "--port",
    "8790",
    "--ip",
    "127.0.0.1",
    "--persist-to",
    persist,
  ],
  { cwd: root, env, stdio: "inherit" },
);
const web = spawn(
  process.execPath,
  ["node_modules/vite/bin/vite.js", "--host", "127.0.0.1"],
  { cwd: root, env, stdio: "inherit" },
);
function stop() {
  api.kill();
  web.kill();
}
process.on("exit", stop);
process.on("SIGINT", () => {
  stop();
  process.exit();
});
process.on("SIGTERM", () => {
  stop();
  process.exit();
});
api.on("exit", (code) => {
  if (code) {
    stop();
    process.exit(code);
  }
});
web.on("exit", (code) => {
  if (code) {
    stop();
    process.exit(code);
  }
});
