// Uploads the harmless demo PDF to every storage path referenced by seeded document versions.
// Usage: node --env-file=.env.local scripts/seed-storage.mjs   (local/demo environments only)
import fs from "node:fs";
import path from "node:path";
import { createClient } from "@supabase/supabase-js";

const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!url || !key) { console.error("Missing NEXT_PUBLIC_SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY"); process.exit(1); }
if (process.env.NODE_ENV === "production" && process.env.ALLOW_DEMO_SEED !== "true") { console.error("Refusing to seed storage in production"); process.exit(1); }

const admin = createClient(url, key, { auth: { persistSession: false } });
const file = fs.readFileSync(path.join(import.meta.dirname, "..", "supabase", "seed-files", "demo-attachment.pdf"));
const { data, error } = await admin.from("document_versions").select("storage_path, documents!inner(requests!inner(requester_id, profiles:profiles!requests_requester_id_fkey!inner(is_demo)))").eq("documents.requests.profiles.is_demo", true);
if (error) { console.error(error.message); process.exit(1); }
let n = 0;
for (const row of data) {
  const { error: e } = await admin.storage.from("request-documents").upload(row.storage_path, file, { contentType: "application/pdf", upsert: true });
  if (e) console.error(row.storage_path, e.message); else n++;
}
console.log(`Uploaded demo attachment to ${n}/${data.length} paths`);
