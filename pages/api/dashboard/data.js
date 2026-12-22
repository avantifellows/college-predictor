import { getSnapshot, viewFor } from "../../../utils/server/dashboard";
import { staffEmail } from "../../../utils/server/staff";

// The dashboard's data for the signed-in staff member: every count, and the
// named lists their role allows (utils/server/dashboard.js viewFor).
export default async function handler(req, res) {
  res.setHeader("Cache-Control", "private, no-store");
  if (req.method !== "GET") return res.status(405).json({ error: "method" });

  const email = await staffEmail(req, res);
  if (!email) return res.status(401).json({ error: "signed-out" });

  let snap;
  try {
    snap = await getSnapshot();
  } catch (e) {
    console.error(`dashboard: build failed: ${e.code || e.message}`);
    return res.status(500).json({ error: "load-failed" });
  }

  const view = viewFor(snap, email);
  if (!view) return res.status(403).json({ error: "not-on-list", email });
  return res.status(200).json(view);
}
