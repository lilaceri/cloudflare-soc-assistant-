/** Works out who is making a request, from the token that Cloudflare Access adds after sign-in. */
import { createRemoteJWKSet, type JWTVerifyGetKey, jwtVerify } from "jose";
import type { Env } from "./index.ts";

/** Someone who uses the app. */
export interface Person {
  /** Shown to everyone. */
  name: string;
  /** Tells people apart. Never shown, because a visitor's name could be copied. */
  key: string;
}

/** Returns who a visitor is, from the random ID kept in their browser. The name is not proof of identity. */
export async function visitor(id: string): Promise<Person> {
  const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(id));
  const key = [...new Uint8Array(hash)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
  return { name: `Analyst ${key.slice(0, 4).toUpperCase()}`, key };
}

/** The Access team's published keys, kept between requests. */
let teamKeys: JWTVerifyGetKey | undefined;

/**
 * Returns the signed-in person's identity, or a visitor's while sign-in is off, or null if the request must be refused.
 *
 * @param request - The request, as passed on by the UI.
 * @param env - The backend's settings.
 * @param keys - Finds the key that signed a token; defaults to the Access team's published keys.
 */
export async function identify(request: Request, env: Env, keys?: JWTVerifyGetKey): Promise<Person | null> {
  if (env.SIGN_IN === "off") return visitor(request.headers.get("x-visitor") ?? "");
  const token = request.headers.get("cf-access-jwt-assertion");
  if (!token || !env.ACCESS_TEAM || !env.ACCESS_AUDIENCE) return null;
  const issuer = `https://${env.ACCESS_TEAM}.cloudflareaccess.com`;
  teamKeys ??= createRemoteJWKSet(new URL(`${issuer}/cdn-cgi/access/certs`));
  try {
    const options = { issuer, audience: env.ACCESS_AUDIENCE, algorithms: ["RS256"], requiredClaims: ["exp"] };
    const { payload } = await jwtVerify(token, keys ?? teamKeys, options);
    return typeof payload.email === "string" && payload.email ? { name: payload.email, key: payload.email } : null;
  } catch {
    return null; // invalid, expired or meant for something else
  }
}
