import { defineConfig } from "vite-plus";

export default defineConfig({
  fmt: { ignorePatterns: ["mcmeta/**", "public/**", "dist/**"] },
  lint: {
    ignorePatterns: ["mcmeta/**", "public/**", "dist/**"],
    jsPlugins: [{ name: "vite-plus", specifier: "vite-plus/oxlint-plugin" }],
    rules: { "vite-plus/prefer-vite-plus-imports": "error" },
    options: { typeAware: true, typeCheck: true },
  },
});
