import Database from "better-sqlite3"
import { mkdirSync } from "fs"
import { join } from "path"

import { findAccounts, initDb, runImport } from "./importer.js"

const PROJECT_ROOT = join(import.meta.dirname, "..")
const DATA_DIR = process.env.DATA_DIR ?? join(PROJECT_ROOT, "data")
const DB_PATH = join(DATA_DIR, "played.db")
const DEFAULT_WOW_PATH = join(
  process.env.HOME!,
  "Games",
  "World of Warcraft",
  "_retail_",
)

const wowPath = process.argv[2] || DEFAULT_WOW_PATH
console.log(`WoW path: ${wowPath}`)

const accounts = findAccounts(wowPath)
if (accounts.length === 0) {
  console.error("No WowPlayed.lua files found. Is the addon installed and the path correct?")
  process.exit(1)
}

mkdirSync(DATA_DIR, { recursive: true })

const db = new Database(DB_PATH)
initDb(db)

const { totalChars, accountCount } = runImport(wowPath, db)

const totalTime = db
  .prepare("SELECT SUM(time_played) as total FROM characters")
  .get() as { total: number }
const days = Math.floor(totalTime.total / 86400)
const hours = Math.floor((totalTime.total % 86400) / 3600)

console.log(`\nDone: ${totalChars} characters across ${accountCount} account(s), ${days}d ${hours}h total`)
console.log(`Database: ${DB_PATH}`)

db.close()
