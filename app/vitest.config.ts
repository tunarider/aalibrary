import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  test: {
    environment: "jsdom",
    globals: false,
    setupFiles: ["./src/test/setup.ts"],
    // CSS Modules는 클래스 이름을 그대로 돌려준다
    css: { modules: { classNameStrategy: "non-scoped" } },
  },
});
