import { defineConfig } from "vite-plus";
import { saveToFile } from "./scripts/save-to-file";

export default defineConfig({
  plugins: [saveToFile()],
  fmt: { ignorePatterns: ["mcmeta/**", "public/**", "dist/**"] },
  lint: {
    ignorePatterns: ["mcmeta/**", "public/**", "dist/**"],
    jsPlugins: [{ name: "vite-plus", specifier: "vite-plus/oxlint-plugin" }],
    rules: { "vite-plus/prefer-vite-plus-imports": "error" },
    options: { typeAware: true, typeCheck: true },
  },
});
