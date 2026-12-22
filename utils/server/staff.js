import fs from "fs";
import zlib from "zlib";
import { getServerSession } from "next-auth/next";
import { authOptions } from "../../pages/api/auth/[...nextauth]";

// Who may open the staff pages: the dashboard (/dashboard) and What's new
// (/changelog). Both admit exactly the people in DASHBOARD_CONFIG, any role:
// Google sign-in (pages/api/auth/[...nextauth].js) says who someone is, the
// list says whether they're in. See docs/STAFF_DASHBOARD.md.

// base64 of the JSON, or of the gzipped JSON
export function setting(name) {
  const file = process.env[`${name}_FILE`];
  if (process.env.NODE_ENV === "development" && file)
    return JSON.parse(fs.readFileSync(file, "utf8"));
  const v = process.env[name];
  if (!v) throw new Error(`${name} is not set`);
  try {
    let buf = Buffer.from(v, "base64");
    if (buf[0] === 0x1f && buf[1] === 0x8b) buf = zlib.gunzipSync(buf);
    return JSON.parse(buf.toString("utf8"));
  } catch {
    // not the parser's message: it quotes the value, a secret
    throw new Error(`${name} is not base64 of JSON`);
  }
}

/** The signed-in staff member's email, lower-cased, or null if signed out. */
export async function staffEmail(req, res) {
  const session = await getServerSession(req, res, authOptions);
  let email = session?.user?.email?.toLowerCase();
  // local development only: be someone on the list without Google
  if (process.env.NODE_ENV === "development" && process.env.DASHBOARD_DEV_EMAIL)
    email = process.env.DASHBOARD_DEV_EMAIL.toLowerCase();
  return email || null;
}

/** This person's entry on the access list, or null if they're not on it. */
export function staffMember(access, email) {
  return (email && access?.people?.[email]) || null;
}
