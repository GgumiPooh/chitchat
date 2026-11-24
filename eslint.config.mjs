import pluginQuery from "@tanstack/eslint-plugin-query";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";
import perfectionist from "eslint-plugin-perfectionist";
import eslintPluginPrettierRecommended from "eslint-plugin-prettier/recommended";
import { defineConfig, globalIgnores } from "eslint/config";

const COMPONENT_PROPS_ANNOTATION =
  "FunctionDeclaration[id.name=/^[A-Z]/] > ObjectPattern > TSTypeAnnotation";

const buildPropOrderingOptions = (multilineSelector) => {
  const customGroups = [
    { groupName: "key", elementNamePattern: "^key$" },
    { groupName: "ref", elementNamePattern: "^ref$" },
    { groupName: "className", elementNamePattern: "^className$" },
    { groupName: "innerClassName", elementNamePattern: ".ClassName$" },
    { groupName: "id", elementNamePattern: "^id$" },
    { groupName: "domAttrs", elementNamePattern: "^(data|aria)-" },
    // INFO: Callbacks prefixed with `on` belong in `handlers`; other function-typed props sit right above them.
    {
      groupName: "functions",
      elementNamePattern: "^(?!on[A-Z])",
      elementValuePattern: "^(<[^>]*>)?\\(.*\\)\\s*=>",
    },
    {
      groupName: "multilineProps",
      modifiers: ["multiline"],
      selector: multilineSelector,
    },
    { groupName: "handlers", elementNamePattern: "^on[A-Z]" },
  ];
  const groups = [
    "key",
    "ref",
    "className",
    "innerClassName",
    "unknown",
    "id",
    "domAttrs",
    "multilineProps",
    "functions",
    "handlers",
  ];

  return {
    type: "unsorted",
    customGroups,
    groups,
  };
};

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  ...pluginQuery.configs["flat/recommended"],
  eslintPluginPrettierRecommended,
  {
    plugins: { perfectionist },
    rules: {
      "react-hooks/capitalized-calls": "error",
      "react/no-array-index-key": "error",
      "react/jsx-no-leaked-render": ["error", { validStrategies: ["coerce", "ternary"] }],
      "perfectionist/sort-jsx-props": ["error", buildPropOrderingOptions("prop")],
      "perfectionist/sort-object-types": ["error", buildPropOrderingOptions("property")],
      "perfectionist/sort-objects": [
        "error",
        {
          ...buildPropOrderingOptions("property"),
          useConfigurationIf: { objectType: "destructured" },
        },
        { type: "unsorted" },
      ],
      curly: ["error", "all"],
      "@typescript-eslint/consistent-type-definitions": ["error", "type"],
      "@typescript-eslint/consistent-type-imports": [
        "error",
        {
          prefer: "type-imports",
          fixStyle: "inline-type-imports",
          disallowTypeAnnotations: true,
        },
      ],
      "no-restricted-syntax": [
        "error",
        {
          selector: "ExportNamedDeclaration[source=null][declaration=null]",
          message:
            "Place 'export' inline on the declaration (export function/const/...) instead of a trailing 'export { ... }'. Re-exports with 'from' are allowed.",
        },
        {
          selector: `${COMPONENT_PROPS_ANNOTATION} > TSTypeLiteral`,
          message:
            "Declare component props as a named type alias ({ComponentName}Props) per AGENTS.md § 1.1.",
        },
        {
          selector: `${COMPONENT_PROPS_ANNOTATION} TSTypeReference[typeName.name="PropsWithChildren"] TSTypeLiteral`,
          message:
            "Declare component props as a named type alias ({ComponentName}Props) instead of an inline PropsWithChildren<{ ... }> per AGENTS.md § 1.1.",
        },
      ],
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              group: [
                "@/app/*/**",
                "@/pages/*/**",
                "@/widgets/*/**",
                "@/features/*/**",
                "@/entities/*/**",
                "@/shared/*/**",
                // INFO: `@x` is FSD's own cross-import gate, not a bypass — `entities/media/@x/message.ts` is a second public API published for one named consumer, and steiger checks that the importer is that consumer.
                // INFO: Allowed on `features` for the same reason: `features/upload-media/@x/author-emoticon.ts` publishes the § 9. picker and editor to the one slice REQUIREMENTS.md § 13.4. says must reuse them.
                "!@/entities/*/@x",
                "!@/entities/*/@x/**",
                "!@/features/*/@x",
                "!@/features/*/@x/**",
              ],
              message:
                "Bypasses the public API. Import from '@/<layer>/<slice|segment>' (its index.ts). For same-segment files, use a relative path like './file' to avoid a circular import through index.ts.",
            },
            {
              group: ["../../**"],
              message:
                "Cross-slice/layer relative import bypasses the public API. Use '@/<layer>/<slice|segment>' instead.",
            },
          ],
        },
      ],
    },
  },
  {
    // INFO: A `.cjs` preload is loaded by `node --require` before any loader is registered, so it cannot be ESM and cannot be anything but `require()`. It is one file under `scripts/` and never reachable from `src/`.
    files: ["scripts/**/*.cjs"],
    rules: { "@typescript-eslint/no-require-imports": "off" },
  },
  globalIgnores([
    // INFO: Default ignores of eslint-config-next:
    ".next/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
    ".claude/**",
    // INFO: Generated by `pnpm ffmpeg-core` and `pnpm cutout-model` — emscripten output, gitignored, and 1,600 findings nobody may act on.
    "public/ffmpeg/**",
    "public/cutout/**",
  ]),
]);

export default eslintConfig;
