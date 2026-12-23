import { expect, test } from "vitest";
import { minutes, startOfDay, words } from "./format";

test("names become words", () => {
  expect(words("login_abuse")).toBe("login abuse");
});

test("a day starts at midnight on the analyst's clock", () => {
  const start = new Date(startOfDay(new Date(2026, 11, 23, 15, 30)));
  expect([start.getDate(), start.getHours(), start.getMinutes()]).toEqual([23, 0, 0]);
});

test("playing time is shown in minutes and seconds", () => {
  expect(minutes(65_900)).toBe("1:05");
});
