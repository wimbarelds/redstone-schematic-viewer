import { defineConfig } from "vite-plus";
import { onlineProxy } from "./scripts/online-proxy";
import { pages } from "./scripts/pages";
import { saveToFile } from "./scripts/save-to-file";

export default defineConfig({
  plugins: [saveToFile(), onlineProxy(), pages()],
  build: {
    // The data of the game is large, but a tenth of that once compressed.
    chunkSizeWarningLimit: 3000,
    rolldownOptions: {
      output: {
        // MIT asks for this notice in every copy, and the build leaves comments out.
        postBanner: (chunk) =>
          chunk.name === "vendor"
            ? "/*! Contains code from deepslate, https://github.com/misode/deepslate. Copyright (c) 2021 Misode, MIT license. */"
            : "",
        // What hardly ever changes gets files of its own, which a browser can keep when the app is updated.
        codeSplitting: {
          groups: [
            { name: "game-data", test: /[\\/]mcmeta[\\/]/ },
            { name: "vendor", test: /[\\/](node_modules|src[\\/]deepslate)[\\/]/ },
          ],
        },
      },
    },
  },
  fmt: {
    // Skills are kept as they were installed.
    ignorePatterns: ["mcmeta/**", "public/**", "dist/**", ".claude/skills/**", "skills-lock.json"],
  },
  lint: {
    ignorePatterns: ["mcmeta/**", "public/**", "dist/**"],
    jsPlugins: [{ name: "vite-plus", specifier: "vite-plus/oxlint-plugin" }],
    rules: { "vite-plus/prefer-vite-plus-imports": "error" },
    options: { typeAware: true, typeCheck: true },
  },
});
