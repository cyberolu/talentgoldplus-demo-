import { onCall, HttpsError, CallableRequest } from "firebase-functions/v2/https";
import { db } from "../core/firebase-admin";

async function recruiter(request: CallableRequest) {
  const uid = request.auth?.uid;
  if (!uid) throw new HttpsError("unauthenticated", "Sign in required.");
  const user = (await db.collection("users").doc(uid).get()).data();
  if (user?.status !== "active" || (user.role !== "superadmin" &&
      !(user.role === "admin" && request.auth?.token.recruitmentAdmin === true))) {
    throw new HttpsError("permission-denied", "Recruitment access required.");
  }
  return uid;
}

function field(value: unknown, max: number): string {
  if (typeof value !== "string" || !value.trim() || value.length > max) {
    throw new HttpsError("invalid-argument", "Invalid vacancy field.");
  }
  return value.trim();
}

const vacancies = db.collection("recruitmentVacancies");

export const saveRecruitmentVacancy = onCall(async (request) => {
  const uid = await recruiter(request);
  const data = request.data ?? {};
  const id = field(data.id, 100);
  if (!/^[a-zA-Z0-9_-]+$/.test(id)) {
    throw new HttpsError("invalid-argument", "Invalid vacancy ID.");
  }
  const record = {
    title: field(data.title, 200),
    description: field(data.description, 12000),
    responsibilities: field(data.responsibilities, 8000),
    essentialExperience: field(data.essentialExperience, 8000),
    salary: field(data.salary, 500),
    hours: field(data.hours, 200),
    location: field(data.location, 300),
    sponsorship: field(data.sponsorship, 2000),
    closingDate: field(data.closingDate, 40),
  };
  if (!Number.isFinite(Date.parse(record.closingDate))) {
    throw new HttpsError("invalid-argument", "Invalid closing date.");
  }
  await db.runTransaction(async (tx) => {
    const ref = vacancies.doc(id);
    const previous = await tx.get(ref);
    if (previous.exists && previous.data()?.status !== "draft") {
      throw new HttpsError("failed-precondition", "Only drafts can be edited.");
    }
    tx.set(ref, {...record, status: "draft", updatedAt: new Date(), updatedBy: uid});
    tx.set(db.collection("auditLogs").doc(), {
      action: "recruitment_vacancy_saved", vacancyId: id,
      performedBy: uid, createdAt: new Date(),
    });
  });
  return {id};
});

export const changeRecruitmentVacancyStatus = onCall(async (request) => {
  const uid = await recruiter(request);
  const id = field(request.data?.id, 100);
  if (!/^[a-zA-Z0-9_-]+$/.test(id)) {
    throw new HttpsError("invalid-argument", "Invalid vacancy ID.");
  }
  const status = request.data?.status;
  await db.runTransaction(async (tx) => {
    const ref = vacancies.doc(id);
    const snap = await tx.get(ref);
    const current = snap.data();
    if (!current) throw new HttpsError("not-found", "Vacancy not found.");
    const allowed = (current.status === "draft" && status === "published") ||
      (current.status === "published" && status === "closed") ||
      (current.status === "closed" && status === "archived");
    if (!allowed) throw new HttpsError("failed-precondition", "Invalid status transition.");
    if (status === "published" && (!(Date.parse(current.closingDate) > Date.now()) ||
        request.data?.publicationApproved !== true)) {
      throw new HttpsError("failed-precondition", "Confirm approval and a future closing date.");
    }
    tx.update(ref, {status, updatedAt: new Date(), updatedBy: uid});
    tx.set(db.collection("auditLogs").doc(), {
      action: "recruitment_vacancy_status_changed", vacancyId: id,
      status, performedBy: uid, createdAt: new Date(),
    });
  });
  return {id, status};
});

export const listRecruitmentVacancies = onCall(async () => {
  const snapshot = await vacancies.where("status", "==", "published").limit(100).get();
  return snapshot.docs.flatMap((doc) => {
    const v = doc.data();
    if (!(Date.parse(v.closingDate) > Date.now())) return [];
    return [{id: doc.id, title: v.title, description: v.description,
      responsibilities: v.responsibilities, essentialExperience: v.essentialExperience,
      salary: v.salary, hours: v.hours, location: v.location,
      sponsorship: v.sponsorship, closingDate: v.closingDate}];
  });
});

export const listRecruitmentAdminVacancies = onCall(async (request) => {
  await recruiter(request);
  const snapshot = await vacancies.limit(100).get();
  return snapshot.docs.map((doc) => ({...doc.data(), id: doc.id}));
});
