/** Turns stored values into text for the page. */

/** Returns a stored name such as `login_abuse` as words. */
export function words(name: string): string {
  return name.replaceAll("_", " ");
}

/** Returns when a day starts in the analyst's own time zone. */
export function startOfDay(now: Date): number {
  return new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
}

/** Returns a playing time in milliseconds as minutes and seconds. */
export function minutes(clock: number): string {
  const seconds = Math.floor(clock / 1000);
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}
