// "Connect" in Settings → Browser extension (#212; owner, 2026-12-13: "ManageYourLife'ın özünə girəndə … oradan da
// login olur … autorizasiya verə bilərik"). The signed-in app asks for a one-time sign-in code for its own user; the
// app hands it to the extension through the extension's script on the app's page, and the extension turns it into
// its OWN session (/auth/v1/verify) — no password typed, and the app's session is not shared (two holders of one
// rotating refresh token would get both revoked). The code is Supabase's magic-link hash: admin generateLink sends
// no e-mail; the code works once and expires with the e-mail OTP lifetime.
import { createClient } from "npm:@supabase/supabase-js@2.45.4";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, content-type, apikey, x-client-info",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });

const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: cors });
  if (req.method !== "POST") return json({ error: "POST only" }, 405);
  const bearer = req.headers.get("Authorization")?.match(/^Bearer\s+(\S+)$/)?.[1];
  const user = bearer ? (await db.auth.getUser(bearer)).data.user : null;
  if (!user?.email) return json({ error: "sign in" }, 401);
  const { data, error } = await db.auth.admin.generateLink({ type: "magiclink", email: user.email });
  const tokenHash = data?.properties?.hashed_token;
  if (error || !tokenHash) return json({ error: error?.message ?? "no code" }, 500);
  return json({ token_hash: tokenHash, email: user.email });
});
