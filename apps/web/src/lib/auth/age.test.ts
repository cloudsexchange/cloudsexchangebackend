import { describe, expect, it } from "vitest";
import { birthDateIssue, MINIMUM_AGE_YEARS } from "./age";

const NOW = new Date("2025-12-15T00:00:00Z");

describe("birthDateIssue", () => {
  it("rejects missing and malformed dates", () => {
    expect(birthDateIssue("", NOW)).toBeTruthy();
    expect(birthDateIssue("not-a-date", NOW)).toBeTruthy();
    expect(birthDateIssue("15/01/1990", NOW)).toBeTruthy();
    expect(birthDateIssue("1990-1-5", NOW)).toBeTruthy();
  });

  it("rejects impossible calendar dates", () => {
    expect(birthDateIssue("2001-02-31", NOW)).toBeTruthy();
    expect(birthDateIssue("1990-13-01", NOW)).toBeTruthy();
    expect(birthDateIssue("1990-00-10", NOW)).toBeTruthy();
  });

  it("rejects users under 18", () => {
    expect(birthDateIssue("2008-01-01", NOW)).toMatch(/18/);
    // Turns 18 the day after "now" — still a minor today.
    expect(birthDateIssue("2007-12-16", NOW)).toMatch(/18/);
  });

  it("accepts users who are exactly 18 today", () => {
    expect(birthDateIssue("2007-12-15", NOW)).toBeNull();
  });

  it("accepts adults and rejects absurd ages", () => {
    expect(birthDateIssue("1990-06-20", NOW)).toBeNull();
    expect(birthDateIssue("1800-01-01", NOW)).toBeTruthy();
    expect(birthDateIssue("3000-01-01", NOW)).toBeTruthy();
  });

  it("enforces the documented minimum age", () => {
    expect(MINIMUM_AGE_YEARS).toBe(18);
  });
});
