import { defineConfig } from "oxlint";

/** @type {Record<string, readonly string[]>} */
const layerImports = {
  sim: [],
  content: ["sim"],
  i18n: [],
  // Content packs keep their own words next to what they describe.
  locale: ["content"],
  ui: ["sim", "content", "i18n"],
  platform: [],
  dev: ["sim", "ui", "i18n"],
};

/** @type {Partial<Record<string, readonly string[]>>} */
const layerTypeImports = {
  locale: ["i18n"],
  platform: ["ui", "app"],
};

const layers = [...Object.keys(layerImports), "app"];
const browserGlobals = [
  "window",
  "self",
  "document",
  "navigator",
  "HTMLElement",
  "HTMLCanvasElement",
  "CanvasRenderingContext2D",
  "OffscreenCanvas",
  "DOMParser",
  "MutationObserver",
  "ResizeObserver",
  "requestAnimationFrame",
  "cancelAnimationFrame",
  "localStorage",
  "sessionStorage",
  "indexedDB",
];

/** @param {readonly string[]} names */
function layerPattern(names) {
  return `(?:^|/)(?:${names.join("|")})(?:/|$)`;
}

export default defineConfig({
  plugins: ["eslint", "typescript"],
  options: { typeAware: true },
  // Enable the same rules as the previous lint configuration.
  categories: { correctness: "off" },
  ignorePatterns: ["dist/", "coverage/"],
  rules: { curly: ["error", "all"] },
  overrides: [
    {
      files: ["src/**/*.ts"],
      rules: {
        "no-var": "error",
        "prefer-const": "error",
        "prefer-rest-params": "error",
        "prefer-spread": "error",
        "typescript/ban-ts-comment": "error",
        "no-array-constructor": "error",
        "typescript/no-duplicate-enum-values": "error",
        "typescript/no-empty-object-type": "error",
        "typescript/no-explicit-any": "error",
        "typescript/no-extra-non-null-assertion": "error",
        "typescript/no-misused-new": "error",
        "typescript/no-namespace": "error",
        "typescript/no-non-null-asserted-optional-chain": "error",
        "typescript/no-require-imports": "error",
        "typescript/no-this-alias": "error",
        "typescript/no-unnecessary-type-constraint": "error",
        "typescript/no-unsafe-declaration-merging": "error",
        "typescript/no-unsafe-function-type": "error",
        "no-unused-expressions": "error",
        "no-unused-vars": "error",
        "typescript/no-wrapper-object-types": "error",
        "typescript/prefer-as-const": "error",
        "typescript/prefer-namespace-keyword": "error",
        "typescript/triple-slash-reference": "error",
        "typescript/switch-exhaustiveness-check": "error",
      },
    },
    ...Object.entries(layerImports).map(
      /** @returns {import("oxlint").OxlintOverride} */
      ([layer, allowed]) => {
        const typeOnly = layerTypeImports[layer] ?? [];
        const forbidden = layers.filter(
          (other) => other !== layer && !allowed.includes(other) && !typeOnly.includes(other),
        );
        /** @type {{ regex: string, allowTypeImports?: boolean }[]} */
        const patterns = [{ regex: layerPattern(forbidden) }];
        if (typeOnly.length > 0) {
          patterns.push({ regex: layerPattern(typeOnly), allowTypeImports: true });
        }

        return {
          files: [`src/${layer}/**/*.ts`],
          rules: { "no-restricted-imports": ["error", { patterns }] },
        };
      },
    ),
    {
      files: ["src/ui/**/*.ts"],
      rules: {
        "no-restricted-globals": ["error", { checkGlobalObject: true, globals: browserGlobals }],
      },
    },
    {
      files: ["src/sim/**/*.ts"],
      rules: {
        "no-restricted-globals": [
          "error",
          {
            checkGlobalObject: true,
            globals: [
              ...browserGlobals,
              "performance",
              "Date",
              "setTimeout",
              "clearTimeout",
              "setInterval",
              "clearInterval",
              "console",
            ],
          },
        ],
        "no-restricted-properties": [
          "error",
          { object: "Math", property: "random", message: "Use the simulation RNG." },
        ],
      },
    },
  ],
});
