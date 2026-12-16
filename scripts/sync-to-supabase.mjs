import fs from "node:fs/promises";
import path from "node:path";

const SUPABASE_URL = process.env.SUPABASE_URL?.replace(/\/$/, "");
const SERVICE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;
const OWNER_USER_ID = process.env.OWNER_USER_ID;
const NOTES_DIR = path.resolve("content/daily-notes");
const UPLOADS_DIR = path.resolve("public/uploads");
const BUCKET = "study-media";

if (!SUPABASE_URL || !SERVICE_KEY || !OWNER_USER_ID) {
  throw new Error("Missing SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY or OWNER_USER_ID GitHub secret.");
}
if (!/^[0-9a-f-]{36}$/i.test(OWNER_USER_ID)) {
  throw new Error("OWNER_USER_ID must be the UUID of the single Recall account.");
}

function addDays(iso, days) {
  const date = new Date(`${iso}T00:00:00.000Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}
function parseMarkdown(raw, file) {
  const match = raw.match(/^---\s*\r?\n([\s\S]*?)\r?\n---\s*(?:\r?\n)?([\s\S]*)$/);
  if (!match) throw new Error(`${file}: expected YAML front matter delimited by ---`);
  const dateMatch = match[1].match(/^date:\s*['"]?(\d{4}-\d{2}-\d{2})['"]?\s*$/m);
  const date = dateMatch?.[1] || path.basename(file).match(/^(\d{4}-\d{2}-\d{2})\.md$/)?.[1];
  if (!date || Number.isNaN(Date.parse(`${date}T00:00:00Z`))) {
    throw new Error(`${file}: missing a valid ISO date field (YYYY-MM-DD).`);
  }
  return { date, body: match[2].trim() };
}
async function walk(dir) {
  let entries;
  try { entries = await fs.readdir(dir, { withFileTypes: true }); }
  catch (e) { if (e.code === "ENOENT") return []; throw e; }
  const out = [];
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...await walk(full));
    else if (entry.isFile() && entry.name.endsWith(".md")) out.push(full);
  }
  return out;
}
async function api(pathname, options = {}) {
  const response = await fetch(`${SUPABASE_URL}${pathname}`, {
    ...options,
    headers: {
      apikey: SERVICE_KEY,
      Authorization: `Bearer ${SERVICE_KEY}`,
      ...(options.body ? { "Content-Type": "application/json" } : {}),
      ...(options.headers || {})
    }
  });
  if (!response.ok) {
    const message = await response.text();
    throw new Error(`Supabase request failed (${response.status}): ${message}`);
  }
  if (response.status === 204) return null;
  const text = await response.text();
  return text ? JSON.parse(text) : null;
}
function encodePath(p) {
  return p.split("/").map(encodeURIComponent).join("/");
}
function mimeType(file) {
  const ext = path.extname(file).toLowerCase();
  return ({ ".jpg":"image/jpeg", ".jpeg":"image/jpeg", ".png":"image/png", ".webp":"image/webp", ".gif":"image/gif", ".svg":"image/svg+xml", ".avif":"image/avif" })[ext] || "application/octet-stream";
}
async function syncMedia() {
  const files = await walk(UPLOADS_DIR);
  for (const file of files) {
    const relative = path.relative(UPLOADS_DIR, file).split(path.sep).join("/");
    const objectPath = `${OWNER_USER_ID}/${relative}`;
    const bytes = await fs.readFile(file);
    const response = await fetch(`${SUPABASE_URL}/storage/v1/object/${BUCKET}/${encodePath(objectPath)}`, {
      method: "POST",
      headers: {
        apikey: SERVICE_KEY,
        Authorization: `Bearer ${SERVICE_KEY}`,
        "Content-Type": mimeType(file),
        "x-upsert": "true",
        "Cache-Control": "3600"
      },
      body: bytes
    });
    if (!response.ok) throw new Error(`Media upload failed for ${relative}: ${response.status} ${await response.text()}`);
    console.log(`Uploaded media: ${relative}`);
  }
}
async function syncNotes() {
  const files = await walk(NOTES_DIR);
  const seen = new Set();
  for (const file of files) {
    const raw = await fs.readFile(file, "utf8");
    const { date, body } = parseMarkdown(raw, file);
    if (seen.has(date)) throw new Error(`More than one daily note exists for ${date}. Keep exactly one file per date.`);
    seen.add(date);
    const query = `user_id=eq.${encodeURIComponent(OWNER_USER_ID)}&note_date=eq.${date}&select=id`;
    const existing = await api(`/rest/v1/daily_notes?${query}`);
    if (existing?.length) {
      await api(`/rest/v1/daily_notes?${query}`, {
        method: "PATCH",
        headers: { Prefer: "return=minimal" },
        body: JSON.stringify({ body_md: body, updated_at: new Date().toISOString() })
      });
      console.log(`Updated daily note: ${date}`);
    } else {
      await api("/rest/v1/daily_notes", {
        method: "POST",
        headers: { Prefer: "return=minimal" },
        body: JSON.stringify({
          user_id: OWNER_USER_ID,
          note_date: date,
          body_md: body,
          revision_step: 0,
          next_review_date: addDays(date, 1)
        })
      });
      console.log(`Created daily note: ${date}`);
    }
  }
  console.log(`Synced ${files.length} daily note file(s). Existing revision schedules were preserved.`);
}

await syncMedia();
await syncNotes();
