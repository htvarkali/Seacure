import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  // Override default ignores of eslint-config-next.
  globalIgnores([
    // Default ignores of eslint-config-next:
    ".next/**",
    ".vinext/**",
    ".wrangler/**",
    "dist/**",
    "coverage/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
  ]),
  {
    files: [
      "src/components/ModelViewer.tsx",
      "src/components/AIInferenceLoader.tsx",
    ],
    rules: {
      // Three.js metadata and post-processing APIs expose intentionally dynamic
      // extension points throughout these legacy viewer components.
      "@typescript-eslint/no-explicit-any": "off",
      // OrbitControls is an imperative external controller whose mutable
      // properties are the supported configuration API.
      "react-hooks/immutability": "off",
    },
  },
]);

export default eslintConfig;
