import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    testTimeout: 60_000,
    hookTimeout: 60_000,
    // Test files share one database; each file creates its own tenants, so files
    // may run in parallel, but tests inside a file run in order.
    sequence: { concurrent: false },
  },
});
