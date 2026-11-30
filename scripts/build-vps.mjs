import { build } from "esbuild";
import { cpSync, mkdirSync, rmSync } from "node:fs";
import { resolve } from "node:path";

// No node_modules, .dev.vars, local DB, or student source materials in this bundle.
const out = resolve("artifacts/vps-release");
rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
await build({
  entryPoints: ["server/node.ts"],
  outfile: `${out}/server.mjs`,
  bundle: true,
  platform: "node",
  format: "esm",
  target: "node22",
  sourcemap: false,
});
cpSync("dist", `${out}/dist`, { recursive: true });
cpSync("migrations", `${out}/migrations`, { recursive: true });
mkdirSync(`${out}/content`);
for (const name of [
  "demo-week.json",
  "demo-next-week.json",
  "foundation-weeks.json",
  "term-plan.json",
  "ladder-bank.json",
  "vocabulary.json",
  "learning-columns.json",
])
  cpSync(`content/${name}`, `${out}/content/${name}`);
console.log(
  "VPS release built in artifacts/vps-release (no credentials included)",
);
