import "server-only";
import { randomInt } from "node:crypto";

// No look-alike characters (0/O, 1/l/I) so a temporary password can be read out or written down.
const ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789";

/**
 * 14-character random temporary password (~81 bits). Redrawn until it has a letter and a
 * digit, so it always satisfies passwordProblem() and the Auth "letters_digits" rule.
 */
export function temporaryPassword(len = 14): string {
  for (;;) {
    let out = "";
    for (let i = 0; i < len; i++) out += ALPHABET[randomInt(ALPHABET.length)];
    if (passwordProblem(out) === null) return out;
  }
}

export function passwordProblem(pw: string): string | null {
  if (pw.length < 10) return "Use at least 10 characters.";
  if (pw.length > 72) return "Use at most 72 characters.";
  if (!/[A-Za-z]/.test(pw) || !/\d/.test(pw)) return "Use letters and at least one number.";
  return null;
}
