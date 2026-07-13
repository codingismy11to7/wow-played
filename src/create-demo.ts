import { readFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"

import Database from "better-sqlite3"

export const CHARACTERS_QUERY = "SELECT * FROM characters ORDER BY time_played DESC"

const INLINE_SCRIPT_MARKER = "<script>"

export const buildDemoHtml = (templateHtml: string, rows: readonly unknown[]): string => {
  const idx = templateHtml.indexOf(INLINE_SCRIPT_MARKER)
  if (idx === -1) {
    throw new Error("create-demo: inline <script> marker not found in template")
  }
  const json = JSON.stringify(rows).replace(/</g, "\\u003c")
  const dataTag = `<script>window.__DEMO_DATA__ = ${json};</script>\n`
  return templateHtml.slice(0, idx) + dataTag + templateHtml.slice(idx)
}

const PROJECT_ROOT = join(import.meta.dirname, "..")
const DATA_DIR = process.env.DATA_DIR ?? join(PROJECT_ROOT, "data")
const DB_PATH = join(DATA_DIR, "played.db")
const TEMPLATE_PATH = join(import.meta.dirname, "public", "index.html")
const OUTPUT_PATH = join(PROJECT_ROOT, "demo.html")

const main = (): void => {
  const db = new Database(DB_PATH, { readonly: true })
  const rows = db.prepare(CHARACTERS_QUERY).all()
  db.close()

  const template = readFileSync(TEMPLATE_PATH, "utf8")
  writeFileSync(OUTPUT_PATH, buildDemoHtml(template, rows))

  console.log(`Wrote ${OUTPUT_PATH} (${rows.length} characters)`)
}

const isMain = process.argv[1] === new URL(import.meta.url).pathname
if (isMain) main()
