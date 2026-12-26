export const fmt = (n: number | null | undefined, d = 1) =>
  n == null || !Number.isFinite(n)
    ? "—"
    : n.toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d })
export const percent = (n: number | null) => (n === null ? "—" : (n * 100).toFixed(0) + "%")
export const deg = (n: number) => Math.round((n * 180) / Math.PI) + "°"
export function download(content: string | ArrayBuffer, filename: string) {
  const url = URL.createObjectURL(
    new Blob([content], {
      type: filename.endsWith(".ply")
        ? "application/octet-stream"
        : filename.endsWith(".zip")
          ? "application/zip"
          : filename.endsWith(".html")
            ? "text/html;charset=utf-8"
            : filename.endsWith(".csv")
              ? "text/csv"
              : "application/json",
    }),
  )
  const el = document.createElement("a")
  el.download = filename
  el.href = url
  el.click()
  setTimeout(() => URL.revokeObjectURL(url), 2000)
}
