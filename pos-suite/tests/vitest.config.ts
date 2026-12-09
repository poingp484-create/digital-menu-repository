import { configDefaults, defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    testTimeout: 60_000,
    hookTimeout: 60_000,
    // Test files share one database; each file creates its own tenants, so files
    // may run in parallel, but tests inside a file run in order.
    sequence: { concurrent: false },
    // The load test runs only when asked for (npm run load).
    exclude: process.env.LOAD ? configDefaults.exclude : [...configDefaults.exclude, "load/**"],
  },
});
