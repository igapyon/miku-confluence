import { mkdir } from "node:fs/promises";
import { build } from "esbuild";

await mkdir("bundle", { recursive: true });

await build({
  bundle: true,
  entryPoints: ["src/runtime.ts"],
  format: "esm",
  outfile: "bundle/miku-confluence-runtime.mjs",
  platform: "node",
  sourcemap: true,
  target: "node22",
});
