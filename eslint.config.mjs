import { dirname } from "path";
import { fileURLToPath } from "url";
import { FlatCompat } from "@eslint/eslintrc";

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

const compat = new FlatCompat({
  baseDirectory: __dirname,
});

const eslintConfig = [
  ...compat.extends("next/core-web-vitals", "next/typescript"),
  // Layering (CLAUDE.md §4): only repositories touch Prisma; UI never imports repositories/services directly.
  {
    files: ["src/**/*.{ts,tsx}"],
    ignores: ["src/server/repositories/**", "src/lib/prisma.ts", "**/*.test.ts"],
    rules: {
      "no-restricted-imports": ["error", { paths: [{ name: "@/lib/prisma", message: "Only src/server/repositories may import Prisma." }] }],
    },
  },
  {
    files: ["src/components/**/*.{ts,tsx}"],
    rules: {
      "no-restricted-imports": ["error", {
        paths: [{ name: "@/lib/prisma", message: "UI must not import Prisma." }],
        patterns: [
          { group: ["@/server/repositories/*"], message: "UI must go through server actions/services." },
          { group: ["@/server/services/*"], allowTypeImports: true, message: "UI may only import types from services." },
        ],
      }],
    },
  },
  {
    ignores: [
      "node_modules/**",
      ".next/**",
      "out/**",
      "build/**",
      "next-env.d.ts",
    ],
  },
];

export default eslintConfig;
