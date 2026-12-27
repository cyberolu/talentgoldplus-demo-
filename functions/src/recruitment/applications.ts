import {onCall, HttpsError} from "firebase-functions/v2/https";
import {onSchedule} from "firebase-functions/v2/scheduler";
import {FieldPath, DocumentReference, Transaction} from "firebase-admin/firestore";
import {db} from "../core/firebase-admin";
import {staff, key, check, applications, jobs, audit, day} from "./shared";
import {accepting} from "./vacancies";
import {rateLimit, validateGuest, validateCV} from "./intake";

const stages = ["received", "reviewing", "shortlisted", "interview", "offered", "rejected", "withdrawn"];
const privateCall = {memory: "512MiB" as const, maxInstances: 5};
const unavailable = () => new HttpsError("failed-precondition", "This vacancy is no longer open.");

export const submitRecruitmentApplication = onCall(privateCall, async (r) => {
  const data = r.data || {};
  const {id, ...candidate} = validateGuest(data);
  const ip = r.rawRequest.ip || r.rawRequest.socket?.remoteAddress;
  check(ip, "Unable to verify the request. Try again later.");
  await rateLimit(ip, candidate.email);
  const parts = validateCV(data.cv);
  const ref = applications.doc(id);
  const job = jobs.doc(candidate.vacancyId);
  await db.runTransaction(async (tx) => {
    const [vacancy, previous] = await tx.getAll(job, ref);
    const v = vacancy.data();
    if (previous.exists) {
      // A retry after a lost response must not replace the CV or create a second record.
      if (previous.get("email") === candidate.email && previous.get("vacancyId") === job.id) return;
      throw new HttpsError("already-exists", "Please reload and try again.");
    }
    const now = Date.now();
    if (!v || !accepting(v, now)) throw unavailable();
    tx.create(ref, {...candidate, title: v.title, submittedAt: now, expiresAt: now + 180 * day,
      stage: "received", revision: 1, parts: parts.length});
    parts.forEach((bytes, i) => tx.create(ref.collection("cv").doc(String(i)), {bytes}));
  });
  return {reference: id};
});

export const listRecruitmentApplications = onCall(async (r) => {
  const {uid} = await staff(r);
  const vacancyId = key(r.data?.vacancyId);
  let query = applications.where("vacancyId", "==", vacancyId).orderBy(FieldPath.documentId()).limit(31);
  if (r.data?.after) query = query.startAfter(key(r.data.after));
  const page = await query.get();
  await db.runTransaction(async (tx) => audit(tx, uid, "list-applicants", {vacancyId}));
  return {items: page.docs.slice(0, 30).filter((d) => d.get("expiresAt") > Date.now())
    .map((d) => ({id: d.id, name: d.get("name"), stage: d.get("stage"),
      submittedAt: d.get("submittedAt"), revision: d.get("revision")})),
  after: page.size > 30 ? page.docs[29].id : null};
});

function erase(tx: Transaction, ref: DocumentReference) {
  for (let i = 0; i < 3; i++) tx.delete(ref.collection("cv").doc(String(i)));
  tx.delete(ref);
}

export const reviewRecruitmentApplication = onCall(privateCall, async (r) => {
  const {uid} = await staff(r);
  const id = key(r.data?.id);
  const action = r.data.action;
  check(["view", "cv", "stage", "erase"].includes(action));
  const ref = applications.doc(id);
  return db.runTransaction(async (tx) => {
    const a = (await tx.get(ref)).data();
    if (!a || a.vacancyId !== key(r.data.vacancyId) ||
      (action !== "erase" && !(a.expiresAt > Date.now()))) {
      throw new HttpsError("not-found", "Application unavailable.");
    }
    const tags = {vacancyId: a.vacancyId, applicationId: id};
    if (action === "cv") {
      const docs = await tx.getAll(...[0, 1, 2].map((n) => ref.collection("cv").doc(String(n))));
      const buffers = docs.slice(0, a.parts).map((d) => d.get("bytes"));
      if (buffers.length !== a.parts || !buffers.every((part) => Buffer.isBuffer(part))) {
        throw new HttpsError("data-loss", "CV incomplete.");
      }
      audit(tx, uid, "download-cv", tags);
      return {cv: Buffer.concat(buffers).toString("base64")};
    }
    if (action === "view") {
      audit(tx, uid, "view", tags);
      return {name: a.name, email: a.email, experience: a.experience, work: a.work,
        letter: a.letter, stage: a.stage, revision: a.revision, expiresAt: a.expiresAt};
    }
    if (a.revision !== r.data.revision) {
      throw new HttpsError("failed-precondition", "Refresh before making changes.");
    }
    if (action === "erase") {
      check(r.data.confirm === true);
      erase(tx, ref);
      audit(tx, uid, "erase", tags);
    } else {
      const stage = r.data.stage;
      check(stages.includes(stage) && stage !== a.stage && a.stage !== "withdrawn");
      tx.update(ref, {stage, revision: a.revision + 1});
      audit(tx, uid, "stage", {...tags, stage});
    }
    return {ok: true};
  });
});

// Bound work per run. Newer expired records cannot hide earlier ones.
export async function sweep(now = Date.now()) {
  for (const group of [applications, db.collection("recruitmentLimits"), db.collection("recruitmentAudit")]) {
    for (let batch = 0; batch < 25; batch++) {
      const expired = await group.where("expiresAt", "<=", now).limit(80).select().get();
      if (expired.empty) break;
      await db.runTransaction(async (tx) => {
        const rows = await tx.getAll(...expired.docs.map((d) => d.ref), {fieldMask: ["expiresAt"]});
        for (const row of rows) {
          if (!row.exists || !(row.get("expiresAt") <= now)) continue;
          if (group === applications) erase(tx, row.ref);
          else tx.delete(row.ref);
        }
      });
    }
  }
}

export const purgeRecruitmentData = onSchedule({
  schedule: "every 60 minutes", timeZone: "Etc/UTC", retryCount: 3, timeoutSeconds: 300,
}, async () => sweep());
