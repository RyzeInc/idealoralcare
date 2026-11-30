import { describe, expect, test } from "vitest";
import { ConvexError } from "convex/values";
import { errorText } from "../convex-error-text";

describe("errorText", () => {
  test("shows a ConvexError's message even when production hides the error text", () => {
    const err = Object.assign(new ConvexError("They're already on their AssureVantage login."), {
      message: "[CONVEX A(access/relink:moveToAssureLogin)] [Request ID: x] Server Error",
    });
    expect(errorText(err)).toBe("They're already on their AssureVantage login.");
  });

  test("pulls the message out of a development stack trace", () => {
    expect(errorText(new Error("[CONVEX M(x)] Uncaught Error: Choose a pack.\n    at handler (x.ts:1:1)"))).toBe("Choose a pack.");
  });
});
