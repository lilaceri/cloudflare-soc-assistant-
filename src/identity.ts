/** Works out who is making a request, from the token that Cloudflare Access adds after sign-in. */
import { createRemoteJWKSet, type JWTVerifyGetKey, jwtVerify } from "jose";
import type { Env } from "./index.ts";

/** The made-up analyst used in local development, where Access does not run. */
export const LOCAL_USER = "local.analyst@soc.example";

/** The Access team's published keys, kept between requests. */
let teamKeys: JWTVerifyGetKey | undefined;

/**
 * Returns the signed-in person's email address, or null if the request must be refused.
 *
 * @param request - The request, as passed on by the UI.
 * @param env - The backend's settings.
 * @param keys - Finds the key that signed a token; defaults to the Access team's published keys.
 */
export async function identify(request: Request, env: Env, keys?: JWTVerifyGetKey): Promise<string | null> {
  if (env.ENVIRONMENT === "local") return LOCAL_USER;
  const token = request.headers.get("cf-access-jwt-assertion");
  if (!token || !env.ACCESS_TEAM || !env.ACCESS_AUDIENCE) return null;
  const issuer = `https://${env.ACCESS_TEAM}.cloudflareaccess.com`;
  teamKeys ??= createRemoteJWKSet(new URL(`${issuer}/cdn-cgi/access/certs`));
  try {
    const options = { issuer, audience: env.ACCESS_AUDIENCE, algorithms: ["RS256"], requiredClaims: ["exp"] };
    const { payload } = await jwtVerify(token, keys ?? teamKeys, options);
    return typeof payload.email === "string" && payload.email ? payload.email : null;
  } catch {
    return null; // invalid, expired or meant for something else
  }
}
