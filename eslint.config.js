import eslint from "@eslint/js";
import react from "eslint-plugin-react";
import reactHooks from "eslint-plugin-react-hooks";
import globals from "globals";
import tseslint from "typescript-eslint";

export default [
  {
    ignores: [
      "**/node_modules/**",
      "**/build/**",
      "**/.react-router/**",
      "**/.turbo/**",
      "**/.tmp/**",
      "pnpm-lock.yaml",
      "s3-bucket/**",
      "**/s3-bucket/**",
    ],
  },
  {
    files: ["**/*.{ts,tsx}"],
    ...eslint.configs.recommended,
    languageOptions: {
      parser: tseslint.parser,
      parserOptions: {
        ecmaFeatures: { jsx: true },
        sourceType: "module",
      },
      globals: {
        ...globals.browser,
        ...globals.node,
      },
    },
    plugins: {
      "@typescript-eslint": tseslint.plugin,
      react,
      "react-hooks": reactHooks,
    },
    rules: {
      ...tseslint.configs.recommended.rules,
      ...react.configs.recommended.rules,
      ...reactHooks.configs.flat.recommended.rules,
      "react/react-in-jsx-scope": "off",
      "react/prop-types": "off",
    },
    settings: {
      react: { version: "19.2" },
    },
  },
  {
    files: ["apps/web/src/**/*.{ts,tsx}"],
    rules: {
      "react-hooks/purity": "off",
      "react-hooks/refs": "off",
      "react-hooks/set-state-in-effect": "off",
      // Text on the accent colour takes `text-(--on-accent)`. A fixed white
      // vanishes on palettes whose accent is light (graphite dark, lime dark).
      "no-restricted-syntax": [
        "error",
        {
          selector:
            "Literal[value=/\\bbg-\\(--accent(-hover)?\\)(?![/\\w-]).*\\btext-white\\b|\\btext-white\\b.*\\bbg-\\(--accent(-hover)?\\)(?![/\\w-])/]",
          message:
            "Use text-(--on-accent) on a bg-(--accent) fill, not text-white: white is invisible on light accents.",
        },
        {
          selector:
            "TemplateElement[value.raw=/\\bbg-\\(--accent(-hover)?\\)(?![/\\w-]).*\\btext-white\\b|\\btext-white\\b.*\\bbg-\\(--accent(-hover)?\\)(?![/\\w-])/]",
          message:
            "Use text-(--on-accent) on a bg-(--accent) fill, not text-white: white is invisible on light accents.",
        },
      ],
    },
  },
  {
    // Type-aware linting for the API only. These three rules each map to a
    // class of defect that reached this codebase: untyped provider payloads,
    // a fire-and-forget send whose rejection could take the process down, and
    // service logging that bypassed the configured pino logger.
    files: ["apps/api/src/**/*.ts"],
    languageOptions: {
      parserOptions: {
        projectService: true,
        tsconfigRootDir: import.meta.dirname,
      },
    },
    rules: {
      "@typescript-eslint/no-explicit-any": "error",
      "@typescript-eslint/no-floating-promises": "error",
      "no-console": "error",
    },
  },
  {
    // node:test files. test() and its siblings return a promise that the
    // runner itself waits for, so awaiting it is not asked for; any other
    // promise left floating is still an error. A test may print what it saw.
    files: ["apps/api/src/**/*.test.ts"],
    rules: {
      "@typescript-eslint/no-floating-promises": [
        "error",
        {
          allowForKnownSafeCalls: [
            {
              from: "package",
              package: "node:test",
              name: ["test", "describe", "it", "suite"],
            },
          ],
        },
      ],
      "no-console": "off",
    },
  },
];
