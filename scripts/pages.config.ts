import { createHash } from "node:crypto"
import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import { defineConfig } from "vite"

function policyHash(name: string) {
  return JSON.stringify(
    createHash("sha256")
      .update(readFileSync("examples/vln/" + name + ".mjs"))
      .digest("hex"),
  )
}
// A separate entry point keeps the local console, model runner, uploads and
// archived reports out of the public deployment.
export default defineConfig({
  root: resolve("src/demo"),
  publicDir: resolve("public"),
  base: "./",
  define: { __STATION_HASH__: policyHash("field"), __ODOMETRY_HASH__: policyHash("odometry") },
  worker: { format: "es" },
  build: {
    outDir: resolve("dist/pages"),
    copyPublicDir: false,
    emptyOutDir: true,
    chunkSizeWarningLimit: 2800,
  },
})
