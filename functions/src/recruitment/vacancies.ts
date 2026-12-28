import {onCall, HttpsError} from "firebase-functions/v2/https";
import {FieldPath} from "firebase-admin/firestore";
import {db, adminAuth} from "../core/firebase-admin";
import {staff, check, field, key, jobs, audit, grants, eligibleProfile} from "./shared";
import seed from "./seed-vacancy.json";

const limits = {
  title: 200, description: 10000, responsibilities: 6000,
  essentialExperience: 6000, salary: 500, hours: 200, location: 300,
  sponsorship: 2000,
};

export function vacancyFields(data: Record<string, unknown>) {
  const fields: Record<string, string> = {};
  for (const [name, size] of Object.entries(limits)) {
    fields[name] = field(data[name], size);
  }
  const date = data.closingDate;
  if (date != null && date !== "") {
    check(typeof date === "string" && /^\d{4}-\d\d-\d\dT\d\d:\d\d:00\.000Z$/.test(date) &&
      Number.isFinite(Date.parse(date)) && new Date(date).toISOString() === date,
    "Choose a valid closing date and time.");
  }
  return {...fields, closingDate: date || null};
}

export function accepting(v?: FirebaseFirestore.DocumentData, now = Date.now()) {
  return v?.status === "published" && Date.parse(v.closingDate) > now;
}

export const recruitmentAccess = onCall(async (r) => {
  const actor = await staff(r, r.data?.action !== "check");
  if (r.data?.action === "check") return actor;
  const uid = field(r.data?.uid, 128);
  check(!uid.includes("/") && typeof r.data.enabled === "boolean" && uid !== actor.uid);
  // Revocation must still work for a disabled or deleted target.
  if (r.data.enabled) {
    const account = await adminAuth.getUser(uid).catch((error) => {
      if (error.code === "auth/user-not-found") return null;
      throw error;
    });
    if (!account || account.disabled) {
      throw new HttpsError("failed-precondition", "Select an active administrator.");
    }
  }
  await db.runTransaction(async (tx) => {
    const target = (await tx.get(db.collection("users").doc(uid))).data();
    if (r.data.enabled && (target?.role !== "admin" || !eligibleProfile(target))) {
      throw new HttpsError("failed-precondition", "Select an active administrator.");
    }
    const ref = grants.doc(uid);
    if (r.data.enabled) tx.set(ref, {enabled: true, grantedBy: actor.uid, grantedAt: Date.now()});
    else tx.delete(ref);
    audit(tx, actor.uid, r.data.enabled ? "grant" : "revoke", {target: uid});
  });
  return {ok: true};
});

export const saveRecruitmentVacancy = onCall(async (r) => {
  const {uid} = await staff(r);
  const data = r.data || {};
  const ref = data.id ? jobs.doc(key(data.id)) : jobs.doc();
  const record = vacancyFields(data);
  await db.runTransaction(async (tx) => {
    const prev = (await tx.get(ref)).data();
    if ((prev && prev.status !== "draft") || (prev?.revision ?? 0) !== data.revision) {
      throw new HttpsError("failed-precondition", "Reload the latest draft before editing.");
    }
    tx.set(ref, {...record, status: "draft", revision: data.revision + 1,
      updatedAt: Date.now(), updatedBy: uid});
    audit(tx, uid, "save", {vacancyId: ref.id});
  });
  return {id: ref.id};
});

// A live correction is never a draft save or a status transition.
export const editPublishedRecruitmentVacancy = onCall(async (r) => {
  const data = r.data || {};
  return db.runTransaction(async (tx) => {
    const {uid} = await staff(r, false, tx);
    const id = key(data.id);
    const ref = jobs.doc(id);
    const current = (await tx.get(ref)).data();
    if (!current) throw new HttpsError("not-found", "Vacancy not found.");
    const now = Date.now();
    if (!accepting(current, now)) {
      throw new HttpsError("failed-precondition", "Only an open, published vacancy can be edited.");
    }
    check(Number.isSafeInteger(data.revision) && data.revision > 0 &&
      data.revision < Number.MAX_SAFE_INTEGER, "A valid vacancy revision is required.");
    if (current.revision !== data.revision) {
      throw new HttpsError("failed-precondition", "Vacancy changed. Reload the latest advert before editing.");
    }
    if (data.publicationApproved !== true) {
      throw new HttpsError("failed-precondition", "Confirm approval before updating the live advert.");
    }
    const record = vacancyFields(data);
    const allowed = new Set([...Object.keys(record), "id", "revision", "publicationApproved"]);
    check(Object.keys(data).every((name) => allowed.has(name)), "Unexpected vacancy field.");
    if (!record.closingDate || !(Date.parse(record.closingDate) > now)) {
      throw new HttpsError("failed-precondition", "Choose a future closing date and time.");
    }

    // Only validated advert fields enter the diff. Never copy arbitrary document
    // metadata, client-supplied audit fields, applicant records or CVs.
    const changes: Record<string, {before: string; after: string}> = {};
    for (const [name, value] of Object.entries(record)) {
      if (value === null || current[name] === value) continue;
      changes[name] = {before: current[name], after: value};
    }
    check(Object.keys(changes).length > 0, "Change at least one field before saving.");
    const revision = data.revision + 1;
    tx.update(ref, {...record, revision, updatedAt: now, updatedBy: uid});
    audit(tx, uid, "edit-published", {vacancyId: id, previousRevision: data.revision, revision, changes});
    return {id, revision};
  });
});

export const changeRecruitmentVacancyStatus = onCall(async (r) => {
  const {uid} = await staff(r);
  const id = key(r.data?.id);
  const status = r.data.status;
  await db.runTransaction(async (tx) => {
    const ref = jobs.doc(id);
    const v = (await tx.get(ref)).data();
    if (!v) throw new HttpsError("not-found", "Vacancy not found.");
    const allowed = (v.status === "draft" && status === "published") ||
      (v.status === "published" && status === "closed") ||
      (v.status === "closed" && status === "archived");
    if (!allowed || r.data.revision !== (v.revision ?? 0)) {
      throw new HttpsError("failed-precondition", "Vacancy changed. Refresh before continuing.");
    }
    if (status === "published") {
      const record = vacancyFields(v);
      if (r.data.publicationApproved !== true || !record.closingDate ||
          !(Date.parse(record.closingDate) > Date.now())) {
        throw new HttpsError("failed-precondition", "Confirm approval and a future closing date.");
      }
    }
    tx.update(ref, {status, revision: (v.revision ?? 0) + 1,
      updatedAt: Date.now(), updatedBy: uid});
    audit(tx, uid, status, {vacancyId: id});
  });
  return {id, status};
});

export const listRecruitmentVacancies = onCall(async () => {
  const snapshot = await jobs.where("status", "==", "published").get();
  return snapshot.docs.filter((doc) => accepting(doc.data())).map((doc) => ({
    id: doc.id, ...vacancyFields(doc.data()),
  })).sort((a, b) => String(a.closingDate).localeCompare(String(b.closingDate)));
});

export const listRecruitmentAdminVacancies = onCall(async (r) => {
  const {uid} = await staff(r);
  const ref = jobs.doc(seed.id);
  await db.runTransaction(async (tx) => {
    if (!(await tx.get(ref)).exists) {
      tx.create(ref, {...vacancyFields({...seed,
        responsibilities: seed.responsibilities.join("\n"),
        essentialExperience: seed.essentialExperience.join("\n")}),
      status: "draft", revision: 1, updatedBy: uid, updatedAt: Date.now()});
      audit(tx, uid, "import-draft", {vacancyId: ref.id});
    }
  });
  let query = jobs.orderBy(FieldPath.documentId()).limit(51);
  if (r.data?.after) query = query.startAfter(key(r.data.after));
  const snap = await query.get();
  return {items: snap.docs.slice(0, 50).map((doc) => {
    const v = doc.data();
    return {id: doc.id, ...vacancyFields(v), status: v.status, revision: v.revision ?? 0};
  }), after: snap.size > 50 ? snap.docs[49].id : null};
});
