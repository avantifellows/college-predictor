import changelog from "../../content/changelog.json";
import { setting, staffEmail, staffMember } from "../../utils/server/staff";

// What's new on Futures (/changelog), for the people the staff dashboard
// admits: signed in with Google and on DASHBOARD_CONFIG, any role. The file
// lives outside public/, so this is the only way to read it.
export default async function handler(req, res) {
  res.setHeader("Cache-Control", "private, no-store");
  if (req.method !== "GET") return res.status(405).json({ error: "method" });

  const email = await staffEmail(req, res);
  if (!email) return res.status(401).json({ error: "signed-out" });

  let access;
  try {
    access = setting("DASHBOARD_CONFIG");
  } catch (e) {
    console.error(`changelog: ${e.message}`);
    return res.status(500).json({ error: "load-failed" });
  }
  const me = staffMember(access, email);
  if (!me) return res.status(403).json({ error: "not-on-list", email });

  const { upcoming, months } = changelog;
  return res.status(200).json({ me: { name: me.name }, upcoming, months });
}
