import { generateKeyPair, SignJWT } from "jose";
import { beforeAll, expect, test } from "vitest";
import { identify, visitor } from "./identity.ts";
import type { Env } from "./index.ts";

const demo: Env = { ...({} as Env), ENVIRONMENT: "demo", SIGN_IN: "access", ACCESS_TEAM: "team", ACCESS_AUDIENCE: "ui" };
const valid = { email: "ana@soc.example", iss: "https://team.cloudflareaccess.com", aud: "ui", exp: Date.now() / 1000 + 60 };
let pair: CryptoKeyPair;
let otherPair: CryptoKeyPair;

beforeAll(async () => {
  [pair, otherPair] = (await Promise.all([generateKeyPair("RS256"), generateKeyPair("RS256")])) as CryptoKeyPair[];
});

/** Asks who sent a request whose token holds the valid claims with some changed. */
async function whoSent(changes: object = {}, env = demo, signedBy = pair): Promise<string | undefined> {
  const token = await new SignJWT({ ...valid, ...changes }).setProtectedHeader({ alg: "RS256" }).sign(signedBy.privateKey);
  const request = new Request("https://ui.example/api/me", { headers: { "cf-access-jwt-assertion": token } });
  return (await identify(request, env, async () => pair.publicKey))?.name;
}

test("a valid token gives the person's email", async () => {
  expect(await whoSent()).toBe("ana@soc.example");
});

test("a request without a token is refused", async () => {
  expect(await identify(new Request("https://ui.example/"), demo, async () => pair.publicKey)).toBeNull();
});

test("a token signed by someone else is refused", async () => {
  expect(await whoSent({}, demo, otherPair)).toBeUndefined();
});

test("a token for another application is refused", async () => {
  expect(await whoSent({ aud: "other" })).toBeUndefined();
});

test("a token from another team is refused", async () => {
  expect(await whoSent({ iss: "https://other.cloudflareaccess.com" })).toBeUndefined();
});

test("an expired token is refused", async () => {
  expect(await whoSent({ exp: 1 })).toBeUndefined();
});

test("a token without an email is refused", async () => {
  expect(await whoSent({ email: undefined })).toBeUndefined();
});

test("sign-in is required unless it is switched off exactly", async () => {
  for (const SIGN_IN of ["", "Off", "false"])
    expect(await identify(new Request("http://localhost/"), { ...demo, SIGN_IN })).toBeNull();
});

test("everyone is refused while the Access settings are missing", async () => {
  expect(await whoSent({}, { ...demo, ACCESS_AUDIENCE: "" })).toBeUndefined();
  expect(await whoSent({}, { ...demo, ACCESS_TEAM: "" })).toBeUndefined();
});

test("while sign-in is off, each browser has its own lasting name, which does not reveal its ID", async () => {
  /** Returns the name given to a browser. */
  const name = async (id: string) =>
    (await identify(new Request("http://localhost/", { headers: { "x-visitor": id } }), { ...demo, SIGN_IN: "off" }))?.name;
  expect(await name("browser-1")).toMatch(/^Analyst [0-9A-F]{4}$/);
  expect(await name("browser-1")).toBe((await visitor("browser-1")).name);
  expect(await name("browser-1")).not.toBe(await name("browser-2"));
});
