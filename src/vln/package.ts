// Limits for the local, uncompressed folder importer. Binary parts are never JSON-encoded.
export const PART_BYTES = 8 * 1024 ** 2
export const CODE_BYTES = 32 * 1024 ** 2
export const FILE_BYTES = 32 * 1024 ** 3
export const FOLDER_BYTES = 64 * 1024 ** 3
export const FOLDER_FILES = 66 // one entry, an optional manifest, up to 64 assets
export type FileSpec = { path: string; bytes: number }
export type ImportPlan = { folderName: string; files: FileSpec[] }
export function fileSize(bytes: number) {
  if (bytes < 1024) return bytes + " B"
  const power = Math.min(3, Math.floor(Math.log2(bytes) / 10))
  return (bytes / 1024 ** power).toFixed(power === 3 ? 2 : 1) + " " + ["B", "KiB", "MiB", "GiB"][power]
}
