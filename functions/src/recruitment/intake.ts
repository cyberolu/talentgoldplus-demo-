import {HttpsError} from "firebase-functions/v2/https";
import {createHmac, randomBytes} from "node:crypto";
import {db} from "../core/firebase-admin";
import {check, field, key, day} from "./shared";

export const maxBytes = 2 * 1024 * 1024;
// Three chunks fit in a single Firestore transaction. Never generate public URLs.
const chunk = 700 * 1024;

export function validateGuest(data: Record<string, unknown>) {
  const vacancyId = key(data.vacancyId);
  const id = key(data.reference);
  check(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(id));
  const name = field(data.name, 150);
  const email = field(data.email, 254).toLowerCase();
  const experience = field(data.experience, 4000);
  const letter = field(data.letter, 6000);
  const work = field(data.work, 40);
  check(/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) && !/[\r\n]/.test(name) &&
    ["authorised", "sponsorship", "unsure"].includes(work) &&
    data.acknowledged === true && data.notice === "rec-01" && !data.website,
  "Check your contact details, work eligibility and privacy acknowledgement.");
  return {id, vacancyId, name, email, experience, letter, work, notice: "rec-01"};
}

export function validateCV(data: unknown): Buffer[] {
  const msg = "Use a PDF CV up to 2 MiB, without scripts or attachments.";
  check(typeof data === "string" && data.length <= 4 * Math.ceil(maxBytes / 3) &&
    data.startsWith("JVBERi0") && !/[^a-zA-Z0-9+/=]/.test(data), msg);
  const pdf = Buffer.from(data, "base64");
  check(pdf.length <= maxBytes && pdf.toString("base64") === data &&
    /^%PDF-[12]\.\d\s/.test(pdf.subarray(0, 10).toString("latin1")) &&
    /%%EOF\s*$/.test(pdf.subarray(-128).toString("latin1")), msg);
  // Basic format filter, NOT a malware scanner. Always download as untrusted.
  check(!/\/(JavaScript|JS|Launch|OpenAction|EmbeddedFile|RichMedia|XFA)\b/i.test(
    pdf.toString("latin1")), msg);
  const parts = [];
  for (let i = 0; i < pdf.length; i += chunk) parts.push(pdf.subarray(i, i + chunk));
  return parts;
}

const limits = db.collection("recruitmentLimits");

// Do not store caller IPs, raw emails or reversible identifiers in counters.
export async function rateLimit(ip: string, email: string) {
  const now = Date.now();
  const window = Math.floor(now / (15 * 60000));
  const bucket = limits.doc("window-" + window);
  const salt = randomBytes(32).toString("hex");
  await db.runTransaction(async (tx) => {
    const global = (await tx.get(bucket)).data();
    if ((global?.count ?? 0) >= 150) {
      throw new HttpsError("resource-exhausted", "Please try again in 15 minutes.");
    }
    const secret = global?.salt || salt;
    const count = (tag: string) => limits.doc(createHmac("sha256", secret).update(tag).digest("hex"));
    const address = count("address:" + ip);
    const inbox = count("inbox:" + email);
    const [a, b] = await tx.getAll(address, inbox);
    if ((a.get("count") || 0) >= 12 || (b.get("count") || 0) >= 4) {
      throw new HttpsError("resource-exhausted", "Please try again in 15 minutes.");
    }
    const expiresAt = now + day;
    tx.set(bucket, {count: (global?.count || 0) + 1, salt: secret, expiresAt});
    for (const snap of [a, b]) {
      tx.set(snap.ref, {count: (snap.get("count") || 0) + 1, expiresAt});
    }
  });
}
