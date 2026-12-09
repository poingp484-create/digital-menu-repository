import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import { passwordProblem, temporaryPassword } from "./passwords";

describe("passwords", () => {
  it("rejects short, long and letter-only/digit-only passwords", () => {
    expect(passwordProblem("abc123")).not.toBeNull();
    expect(passwordProblem("a".repeat(73) + "1")).not.toBeNull();
    expect(passwordProblem("onlyletterspassword")).not.toBeNull();
    expect(passwordProblem("12345678901")).not.toBeNull();
    expect(passwordProblem("Counter2026x")).toBeNull();
  });
  it("temporary passwords always pass the policy and avoid look-alike characters", () => {
    for (let i = 0; i < 5000; i++) {
      const p = temporaryPassword();
      expect(p).toHaveLength(14);
      expect(passwordProblem(p)).toBeNull();
      expect(p).not.toMatch(/[01OIl]/);
    }
  });
});
