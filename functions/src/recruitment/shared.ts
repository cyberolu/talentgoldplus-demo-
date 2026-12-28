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

// Unlike requireAdmin (role only), recruitment must also check session
// revocation, approval and the separate administrator grant on every call.
export function eligibleProfile(user?: FirebaseFirestore.DocumentData): boolean {
  if (!user || (user.role !== "superadmin" && user.role !== "admin")) return false;
  const has = (name: string) => Object.prototype.hasOwnProperty.call(user, name);
  if (has("banned") && user.banned !== false) return false;
  // Only the original superadmin schema qualifies. In particular, null,
  // empty strings and partially populated review records are NOT absent.
  if (!has("status")) return user.role === "superadmin" && !has("approvalStatus");
  return user.status === "active" && (!has("approvalStatus") || user.approvalStatus === "approved");
}

export async function staff(r: CallableRequest, ownerOnly = false, tx?: Transaction) {
  const uid = r.auth?.uid;
  const signedIn = r.auth?.token?.auth_time;
  if (!uid || typeof signedIn !== "number" || !Number.isSafeInteger(signedIn) || signedIn <= 0) {
    throw new HttpsError("unauthenticated", "Sign in required.");
  }
  const account = await adminAuth.getUser(uid).catch((error) => {
    if (error.code === "auth/user-not-found") {
      throw new HttpsError("unauthenticated", "Session no longer valid.");
    }
    throw error;
  });
  const denied = new HttpsError("permission-denied", "Recruitment access required.");
  if (account.disabled) throw denied;
  // auth_time is in seconds. A refreshed token does not change the sign-in time.
  const validFrom = account.tokensValidAfterTime === undefined ?
    0 : Date.parse(account.tokensValidAfterTime);
  if (!Number.isFinite(validFrom) || signedIn * 1000 < validFrom) {
    throw new HttpsError("unauthenticated", "Session no longer valid.");
  }

  // Published edits read both documents in the same transaction as the vacancy.
  const read = (ref: FirebaseFirestore.DocumentReference) => tx ? tx.get(ref) : ref.get();
  const profile = (await read(db.collection("users").doc(uid))).data();
  if (!eligibleProfile(profile)) throw denied;
  const owner = profile?.role === "superadmin";
  if (!owner && (ownerOnly || (await read(grants.doc(uid))).get("enabled") !== true)) {
    throw denied;
  }
  return {uid, owner};
}

export function audit(tx: Transaction, uid: string, action: string,
  details: Record<string, string> | {
    vacancyId: string; previousRevision: number; revision: number;
    changes: Record<string, {before: string; after: string}>;
  } = {}) {
  const now = Date.now();
  tx.create(db.collection("recruitmentAudit").doc(), {
    action, performedBy: uid, ...details, createdAt: now,
    expiresAt: now + 180 * day,
  });
}
