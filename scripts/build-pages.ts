import { cp, copyFile } from "node:fs/promises"
import { build } from "vite"
import config from "./pages.config"

await build({ ...config, configFile: false })
for (const file of ["LICENSE", "THIRD_PARTY_NOTICES.md"]) await copyFile(file, "dist/pages/" + file)
await cp("public/licenses", "dist/pages/public/licenses", { recursive: true })
await copyFile("public/mark.svg", "dist/pages/mark.svg")
