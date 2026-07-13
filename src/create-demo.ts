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
