import { defineConfig } from "vite"
import { vlnPlugin } from "./scripts/vln/server.ts"

export default defineConfig({
  base: "./",
  plugins: [vlnPlugin()],
  server: {
    watch: {
      ignored: [
        "**/.local/**",
        "**/experiments/runs/**",
        "**/algorithms/vln/**",
        "**/algorithms/evaluators/**",
      ],
    },
    fs: {
      deny: [
        ".env",
        ".env.*",
        "*.{crt,pem}",
        "**/.git/**",
        "**/.local/**",
        "**/algorithms/vln/**",
        "**/algorithms/evaluators/**",
        "**/experiments/runs/**",
        "**/*.{pth,pt,safetensors,ckpt,onnx,gguf,weights,bin}",
      ],
    },
  },
  worker: { format: "es" },
  build: { target: "es2022", chunkSizeWarningLimit: 950 },
})
