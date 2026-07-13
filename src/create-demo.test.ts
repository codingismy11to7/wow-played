import { describe, expect, it } from "vitest"

import { buildDemoHtml } from "./create-demo.js"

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
