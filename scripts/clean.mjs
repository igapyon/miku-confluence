import { rm } from "node:fs/promises";

await Promise.all([
  rm("dist", { recursive: true, force: true }),
  rm("bundle", { recursive: true, force: true }),
  rm("release-assets", { recursive: true, force: true }),
]);
