import { cpSync, rmSync } from "node:fs"

import { build } from "esbuild"

rmSync("dist", { recursive: true, force: true })

const shared = {
  bundle: true,
  platform: "node",
  target: "node20",
  external: ["better-sqlite3"],
}

await build({
  ...shared,
  entryPoints: ["src/server.ts"],
  outfile: "dist/server.js",
  format: "esm",
  banner: {
    js: "import { createRequire } from 'module'; const require = createRequire(import.meta.url);",
  },
})

await build({
  ...shared,
  entryPoints: ["src/electron-main.ts"],
  outfile: "dist/electron-main.cjs",
  format: "cjs",
  external: ["electron", "better-sqlite3"],
})

cpSync("src/public", "dist/public", { recursive: true })
cpSync("addon/WowPlayed", "dist/addon/WowPlayed", { recursive: true })
cpSync("build/icon.png", "dist/icon.png")

console.log("build complete")
