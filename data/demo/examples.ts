/** The example history. Reasons describe only what the evidence shows. */
import type { Example } from "./history.ts";

const [assign, close, note, escalate] = (["assign", "close", "note", "escalate"] as const).map(
  (action) => (reason: string, value?: string) => ({ action, reason, value }),
);
const confirmed = (reason: string) => close(reason, "true_positive");

export const EXAMPLES: Example[] = [
  {
    scenario: "path_scanning",
    days: 13.6,
    analyst: 1,
    decisions: [confirmed("Many missing pages requested in a row. Nothing sensitive was returned.")],
  },
  {
    scenario: "config_probe",
    days: 13.1,
    analyst: 2,
    decisions: [confirmed("Looked for configuration and repository files. All requests failed.")],
  },
  {
    scenario: "sql_injection",
    days: 12.4,
    analyst: 1,
    decisions: [
      assign("I will look into this"),
      note("Quotes and UNION SELECT in the parameters"),
      confirmed("SQL injection attempts. Asked the shop team to check the affected page."),
    ],
  },
  {
    scenario: "forgotten_password",
    days: 11.8,
    analyst: 3,
    decisions: [close("One user, a few failed logins, then nothing unusual. Probably a forgotten password.", "false_positive")],
  },
  {
    scenario: "scraping",
    days: 11.2,
    analyst: 2,
    decisions: [confirmed("Script that copies product pages in order. Added to the watch list.")],
  },
  {
    scenario: "brute_force",
    days: 10.5,
    analyst: 3,
    decisions: [assign("Taking this one"), confirmed("One account, many passwords. Asked the user to change theirs.")],
  },
  {
    scenario: "authorised_scan",
    days: 9.9,
    analyst: 1,
    decisions: [close("The user agent names an authorised security scanner, and the scan was announced.", "benign")],
  },
  {
    scenario: "xss",
    days: 9.3,
    analyst: 2,
    decisions: [confirmed("Script tags in the search field. Several were blocked with 403.")],
  },
  {
    scenario: "voucher_guessing",
    days: 8.7,
    analyst: 3,
    decisions: [confirmed("Tries voucher codes one after another. Asked for a limit on attempts.")],
  },
  {
    scenario: "broken_links",
    days: 8.1,
    analyst: 1,
    decisions: [close("Missing guide pages after a release, requested by ordinary browsers.", "false_positive")],
  },
  {
    scenario: "credential_stuffing",
    days: 7.4,
    analyst: 2,
    decisions: [
      escalate("Many different accounts from one client"),
      confirmed("Leaked passwords tried on many accounts. The login team has reset the affected ones."),
    ],
  },
  {
    scenario: "object_id_enumeration",
    days: 6.9,
    analyst: 3,
    decisions: [assign("Checking which records were returned"), confirmed("Went through record numbers in order.")],
  },
  {
    scenario: "http_flood",
    days: 6.2,
    analyst: 1,
    decisions: [confirmed("Search was overloaded and answered 503 for a short time.")],
  },
  {
    scenario: "path_traversal",
    days: 5.6,
    analyst: 2,
    decisions: [assign("Looks serious"), confirmed("Tried to read system files with ../ in the file parameter.")],
  },
  {
    scenario: "forced_browsing",
    days: 4.8,
    analyst: 3,
    decisions: [confirmed("Tried admin pages without rights. All were refused.")],
  },
  {
    scenario: "sql_injection",
    days: 4.1,
    client: "198.19.77.12",
    analyst: 2,
    decisions: [confirmed("Same payloads as an earlier SQL injection, from another client.")],
  },
  {
    scenario: "command_injection",
    days: 3.5,
    analyst: 1,
    decisions: [escalate("Shell commands in the request body. The server team should check the convert service.")],
  },
  {
    scenario: "error_fuzzing",
    days: 2.9,
    analyst: 3,
    decisions: [close("Broken input caused server errors. It is unclear whether it was on purpose.", "inconclusive")],
  },
  { scenario: "authorised_scan", days: 2.4, analyst: 1, decisions: [close("The announced security scan again.", "benign")] },
  {
    scenario: "path_traversal",
    days: 1.9,
    client: "198.19.88.40",
    analyst: 2,
    decisions: [assign("Same pattern as last week, checking the results")],
  },
  { scenario: "ssrf", days: 1.5, analyst: 3, decisions: [escalate("Asks the preview service for internal addresses")] },
  { scenario: "credential_stuffing", days: 1.2, client: "198.19.99.63" },
  { scenario: "vulnerable_component_probe", days: 1.1 },
  { scenario: "scraping", days: 1.05 },
];
