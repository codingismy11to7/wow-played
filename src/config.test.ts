import * as ConfigProvider from "effect/ConfigProvider"
import * as Effect from "effect/Effect"
import { describe, expect, it } from "vitest"

import { dataDirConfig } from "./server.js"

describe("dataDirConfig", () => {
  it("uses the DATA_DIR override when present", async () => {
    const provider = ConfigProvider.fromMap(new Map([["DATA_DIR", "/custom/dir"]]))
    const result = await Effect.runPromise(Effect.withConfigProvider(dataDirConfig, provider))
    expect(result).toBe("/custom/dir")
  })

  it("defaults to the project data directory", async () => {
    const provider = ConfigProvider.fromMap(new Map())
    const result = await Effect.runPromise(Effect.withConfigProvider(dataDirConfig, provider))
    expect(result.endsWith("/data")).toBe(true)
  })
})
