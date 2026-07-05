import eslint from "@eslint/js"
import tseslint from "typescript-eslint"
import preferArrow from "eslint-plugin-prefer-arrow"
import simpleImportSort from "eslint-plugin-simple-import-sort"
import * as effectPlugin from "@effect/eslint-plugin"

export default tseslint.config(
  { ignores: ["dist"] },
  eslint.configs.recommended,
  tseslint.configs.recommended,
  {
    files: ["src/**/*.ts"],
    plugins: {
      "prefer-arrow": preferArrow,
      "simple-import-sort": simpleImportSort,
      "@effect": effectPlugin,
    },
    rules: {
      "prefer-arrow/prefer-arrow-functions": "error",
      "simple-import-sort/imports": "error",
      "simple-import-sort/exports": "error",
      "@effect/no-import-from-barrel-package": ["error", {
        packageNames: ["effect", "@effect/platform", "@effect/platform-node"],
      }],
      "quotes": ["warn", "double"],
      "arrow-parens": ["warn", "as-needed"],
      "arrow-body-style": ["warn", "as-needed"],
      "comma-dangle": ["warn", "always-multiline"],
    },
  },
)
