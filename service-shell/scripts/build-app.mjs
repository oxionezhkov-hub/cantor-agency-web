import { build } from "vite";
import { copyFile, mkdir } from "node:fs/promises";
import { resolve } from "node:path";

process.env.VITE_SERVICE_PREVIEW = "true";
const outDir = resolve("../app");
await build({
  configFile: "vite.preview.config.ts",
  base: "/app/",
  build: { outDir, emptyOutDir: true },
});
for (const page of ["", "admin", "admin/checklist", "admin/staff", "admin/comments", "cabinet", "staff"]) {
  const path = resolve(outDir, page);
  await mkdir(path, { recursive: true });
  await copyFile(resolve(outDir, "preview.html"), resolve(path, "index.html"));
}
