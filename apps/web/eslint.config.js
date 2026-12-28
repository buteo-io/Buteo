import js from "@eslint/js";
import tseslint from "typescript-eslint";
import prettier from "eslint-config-prettier";
import reactHooks from "eslint-plugin-react-hooks";
import reactRefresh from "eslint-plugin-react-refresh";

export default tseslint.config(
  js.configs.recommended,
  tseslint.configs.recommended,
  prettier,
  {
    files: ["src/**/*.{ts,tsx}"],
    languageOptions: {
      parserOptions: {
        project: "./tsconfig.json",
      },
    },
    plugins: {
      "react-hooks": reactHooks,
      "react-refresh": reactRefresh,
    },
    rules: {
      ...reactHooks.configs.recommended.rules,
      "react-refresh/only-export-components": "warn",
      "@typescript-eslint/no-explicit-any": "error",
      "@typescript-eslint/no-unused-vars": [
        "error",
        { argsIgnorePattern: "^_" },
      ],
    },
  },
  {
    // Screens keep their small hooks next to the component that uses them;
    // fast refresh falls back to a full reload for those files in dev.
    files: ["src/screens/**", "src/flows/**", "src/components/**"],
    rules: { "react-refresh/only-export-components": "off" },
  },
  {
    files: ["public/sw.js"],
    languageOptions: { globals: { caches: "readonly", self: "readonly" } },
  },
  {
    ignores: ["dist/", "node_modules/"],
  },
);
