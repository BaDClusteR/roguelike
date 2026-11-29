import { defineConfig } from "eslint/config";
import tseslint from "typescript-eslint";

const layerImports = {
  sim: [],
  content: ["sim"],
  i18n: [],
  locale: [],
  ui: ["sim", "content", "i18n"],
  platform: [],
  dev: ["sim", "ui", "i18n"],
};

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

function layerPattern(names) {
  return `(?:^|/)(?:${names.join("|")})(?:/|$)`;
}

export default defineConfig(
  { ignores: ["dist/", "coverage/"] },
  { rules: { curly: ["error", "all"] } },
  {
    files: ["src/**/*.ts"],
    extends: [tseslint.configs.recommended],
    languageOptions: {
      parserOptions: { projectService: true, tsconfigRootDir: import.meta.dirname },
    },
    rules: {
      "@typescript-eslint/no-explicit-any": "error",
      "@typescript-eslint/switch-exhaustiveness-check": "error",
    },
  },
  Object.entries(layerImports).map(([layer, allowed]) => {
    const typeOnly = layerTypeImports[layer] ?? [];
    const forbidden = layers.filter(
      (other) => other !== layer && !allowed.includes(other) && !typeOnly.includes(other),
    );

    const patterns = [{ regex: layerPattern(forbidden) }];
    if (typeOnly.length > 0) {
      patterns.push({ regex: layerPattern(typeOnly), allowTypeImports: true });
    }

    return {
      files: [`src/${layer}/**/*.ts`],
      rules: { "no-restricted-imports": ["error", { patterns }] },
    };
  }),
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
);
