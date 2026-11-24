import fsd from "@feature-sliced/steiger-plugin";
import { defineConfig } from "steiger";

export default defineConfig([
  ...fsd.configs.recommended,
  {
    // WARN: ESLint's public API rule blocks slice grouping folder paths (`@/<layer>/*/**`), so disable `excessive-slicing` instead of warning to group slices.
    rules: {
      "fsd/excessive-slicing": "off",
    },
  },
  {
    // WARN: In a two-person app, features/widgets legitimately have a single consumer, and entity consumers are mostly Route Handlers under `app/` that steiger does not scan.
    files: ["./src/widgets/**", "./src/features/**", "./src/entities/**"],
    rules: {
      "fsd/insignificant-slice": "warn",
    },
  },
  {
    // WARN: "geeknews" ends in "s" (news), which steiger naively infers as plural.
    files: ["./src/entities/**"],
    rules: {
      "fsd/inconsistent-naming": "off",
    },
  },
]);
