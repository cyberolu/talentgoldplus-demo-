import {CallableRequest, HttpsError} from "firebase-functions/v2/https";
import {Transaction} from "firebase-admin/firestore";
import {db, adminAuth} from "../core/firebase-admin";

export const jobs = db.collection("recruitmentVacancies");
export const applications = db.collection("recruitmentApplications");
export const grants = db.collection("recruitmentAccess");
export const day = 86400000;

export function check(ok: unknown, msg = "Check the supplied details."): asserts ok {
  if (!ok) throw new HttpsError("invalid-argument", msg);
}

export function field(value: unknown, max: number): string {
  check(typeof value === "string" && value.length <= max && value.trim() &&
    // eslint-disable-next-line no-control-regex
    !/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(value));
  return value.trim();
}

export function key(value: unknown) {
  check(typeof value === "string" && /^[a-zA-Z0-9_-]{1,100}$/.test(value) &&
    !/^__.*__$/.test(value), "Invalid reference.");
  return value;
}

export async function staff(r: CallableRequest, ownerOnly = false) {
  const uid = r.auth?.uid;
  if (!uid) throw new HttpsError("unauthenticated", "Sign in required.");
  const account = await adminAuth.getUser(uid);
  const user = (await db.collection("users").doc(uid).get()).data();
  const owner = user?.role === "superadmin";
  const assigned = !ownerOnly && user?.role === "admin" &&
    (await grants.doc(uid).get()).data()?.enabled === true;
  if (account.disabled || user?.status !== "active" || (!owner && !assigned) ||
    Number(r.auth?.token.auth_time || 0) * 1000 < Date.parse(account.tokensValidAfterTime || "1970-01-01")) {
    throw new HttpsError("permission-denied", "Recruitment access required.");
  }
  return {uid, owner};
}

export function audit(tx: Transaction, uid: string, action: string,
  details: Record<string, string> = {}) {
  tx.create(db.collection("recruitmentAudit").doc(), {
    action, performedBy: uid, ...details, createdAt: Date.now(),
    expiresAt: Date.now() + 180 * day,
  });
}
