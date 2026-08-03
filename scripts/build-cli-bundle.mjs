import { mkdir } from "node:fs/promises";
import { build } from "esbuild";

await mkdir("bundle", { recursive: true });

await build({
  bundle: true,
  entryPoints: ["src/bundle-entry.ts"],
  format: "esm",
  outfile: "bundle/miku-confluence.mjs",
  platform: "node",
  sourcemap: true,
  target: "node22",
  banner: { js: "#!/usr/bin/env node" },
});
