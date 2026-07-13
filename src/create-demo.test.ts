import { readFileSync } from "node:fs"
import { join } from "node:path"

import Database from "better-sqlite3"
import { describe, expect, it } from "vitest"

import { buildDemoHtml, CHARACTERS_QUERY } from "./create-demo.js"
import { initDb } from "./importer.js"

const TEMPLATE = `<head>
  <script src="https://cdn.jsdelivr.net/npm/chart.js@4"></script>
</head>
<body></body>
<script>
  console.log("app");
</script>`

describe("buildDemoHtml", () => {
  it("injects a __DEMO_DATA__ script before the inline app script", () => {
    const out = buildDemoHtml(TEMPLATE, [{ name: "Demodude", time_played: 360000 }])
    const dataIdx = out.indexOf("window.__DEMO_DATA__")
    const appIdx = out.indexOf("<script>\n  console.log")
    expect(dataIdx).toBeGreaterThan(-1)
    expect(dataIdx).toBeLessThan(appIdx)
  })

  it("embeds the rows as JSON", () => {
    const out = buildDemoHtml(TEMPLATE, [{ name: "Demodude", time_played: 360000 }])
    expect(out).toContain("window.__DEMO_DATA__ = [{\"name\":\"Demodude\",\"time_played\":360000}]")
  })

  it("does not inject before the CDN script tag", () => {
    const out = buildDemoHtml(TEMPLATE, [])
    expect(out.indexOf("window.__DEMO_DATA__")).toBeGreaterThan(out.indexOf("chart.js@4"))
  })

  it("escapes < so embedded markup cannot close the script tag", () => {
    const out = buildDemoHtml(TEMPLATE, [{ guild: "</script><b>x" }])
    expect(out).not.toContain("</script><b>x")
    expect(out).toContain("\\u003c/script>\\u003cb>x")
  })

  it("throws when the inline script marker is missing", () => {
    expect(() => buildDemoHtml("<html><body></body></html>", [])).toThrow()
  })
})

describe("demo snapshot against the real template", () => {
  it("embeds queried rows into src/public/index.html", () => {
    const db = new Database(":memory:")
    initDb(db)
    db.prepare(
      "INSERT INTO characters (account, server, name, class, time_played) VALUES (?, ?, ?, ?, ?)",
    ).run("Acc#1", "Illidan", "Demodude", "Mage", 360000)
    const rows = db.prepare(CHARACTERS_QUERY).all()
    db.close()

    const template = readFileSync(join(import.meta.dirname, "public", "index.html"), "utf8")
    const html = buildDemoHtml(template, rows)

    expect(html).toContain("window.__DEMO_DATA__")
    expect(html).toContain("Demodude")
    expect(html.indexOf("window.__DEMO_DATA__")).toBeLessThan(html.indexOf("function escapeHtml"))
  })
})
