// Destructive fixtures: run only against disposable local emulators.
const {test, after} = require("node:test");
const assert = require("node:assert/strict");
const {randomUUID} = require("node:crypto");
const project = "demo-tgp-rec";
if (process.env.GCLOUD_PROJECT !== project ||
    !/^127\.0\.0\.1:\d+$/.test(process.env.FIRESTORE_EMULATOR_HOST) ||
    !/^127\.0\.0\.1:\d+$/.test(process.env.FIREBASE_AUTH_EMULATOR_HOST)) {
  throw Error("Use emulators:exec with the demo-tgp-rec project only.");
}
process.env.FIREBASE_CONFIG = JSON.stringify({projectId: project});
const {app, db, adminAuth} = require("../lib/core/firebase-admin");
const api = require("../lib/index");
const {sweep} = require("../lib/recruitment/applications");
const {day, applications, jobs} = require("../lib/recruitment/shared");
const seed = require("../src/recruitment/seed-vacancy.json");
const run = (fn, uid, data = {}, ip = "127.0.0.1") => api[fn].run({
  auth: uid ? {uid, token: {auth_time: Math.floor(Date.now()/1000)+1}} : undefined,
  data, rawRequest: {ip},
});
const denied = (promise, code = "permission-denied") => assert.rejects(promise, {code});
const user = async (role) => {
  const {uid} = await adminAuth.createUser({email: randomUUID() + "@example.org"});
  await db.doc("users/" + uid).set({role, status: "active"});
  return uid;
};
const list = (uid) => run("listRecruitmentAdminVacancies", uid);
const open = () => run("listRecruitmentVacancies");
const submit = (data, ip) => run("submitRecruitmentApplication", null, data, ip);
const transition = (uid, id, revision, status, publicationApproved = true) =>
  run("changeRecruitmentVacancyStatus", uid, {id, revision, status, publicationApproved});
const guest = (vacancyId) => ({vacancyId, reference: randomUUID(),
  email: randomUUID() + "@example.org", name: "Example Candidate", work: "unsure",
  letter: "Covering letter", experience: "My experience", acknowledged: true,
  notice: "rec-01", cv: Buffer.from("%PDF-1.7\nTest\n%%EOF").toString("base64")});
const review = (uid, data, action, more) => run("reviewRecruitmentApplication", uid, {
  id: data.reference, vacancyId: data.vacancyId, action, ...more,
});
const save = (uid, data) => run("saveRecruitmentVacancy", uid, data);
after(async () => app.delete());

test("staff grants, draft import, publication, guest review and right to erasure", async () => {
  const owner = await user("superadmin");
  const admin = await user("admin");
  const member = await user("athlete");
  const access = (uid, enabled) => run("recruitmentAccess", uid, {uid: admin, enabled});
  await denied(list(null), "unauthenticated");
  await denied(list(member));
  await denied(list(admin));
  await denied(access(admin, true));
  await access(owner, true);
  const draft = (await list(admin)).items.find((v) => v.id === seed.id);
  assert.equal(draft.title, seed.title);
  assert.equal(draft.salary, seed.salary);
  assert.equal(draft.status, "draft");
  assert.ok(!(await open()).some((v) => v.id === seed.id));
  await denied(submit(guest(seed.id)), "failed-precondition");
  assert.equal(draft.closingDate, seed.closingDate);

  await denied(
    transition(admin, seed.id, draft.revision, "published", false),
    "failed-precondition"
  );

  const {id: noDeadlineId} = await save(admin, {
    ...draft, closingDate: null, id: null, revision: 0,
  });

  await denied(
    transition(admin, noDeadlineId, 1, "published", true),
    "failed-precondition"
  );

  assert.ok(!(await open()).some((v) => v.id === seed.id));
  assert.ok(!(await open()).some((v) => v.id === noDeadlineId));
  const closingDate = new Date(Date.now()+day).toISOString().slice(0,16)+":00.000Z";
  const {id} = await save(admin, {...draft, closingDate, id: null, revision: 0});
  await denied(transition(admin, id, 1, "published", false), "failed-precondition");
  await transition(admin, id, 1, "published");
  await denied(save(admin, {...draft, id, revision: 2}), "failed-precondition");
  const publicRole = (await open()).find((v) => v.id === id);
  assert.ok(publicRole && !publicRole.updatedBy);
  const person = guest(id);
  const pdf = Buffer.alloc(2097152, 32);
  pdf.write("%PDF-1.7\n");
  pdf.write("%%EOF", pdf.length - 5);
  person.cv = pdf.toString("base64");
  assert.deepEqual(await submit(person), {reference: person.reference});
  await submit(person);
  const page = await run("listRecruitmentApplications", admin, {vacancyId: id});
  assert.equal(page.items.length, 1);
  assert.equal(page.items[0].email, undefined);
  await denied(review(null, person, "cv"), "unauthenticated");
  await denied(review(member, person, "view"));
  await denied(review(admin, {...person, vacancyId: seed.id}, "view"), "not-found");
  assert.equal((await review(admin, person, "view")).email, person.email);
  assert.ok((await review(admin, person, "cv")).cv === person.cv);
  await review(admin, person, "stage", {stage: "shortlisted", revision: 1});
  await denied(review(admin, person, "stage", {stage: "rejected", revision: 1}), "failed-precondition");
  await access(owner, false);
  await denied(review(admin, person, "cv"));
  await access(owner, true);
  await db.doc("users/" + admin).update({status: "suspended"});
  await denied(review(admin, person, "view"));
  await transition(owner, id, 2, "closed");
  await denied(submit(guest(id)), "failed-precondition");
  await transition(owner, id, 3, "archived");
  assert.ok(!(await open()).some((v) => v.id === id));
  await denied(review(owner, person, "erase", {revision: 2}), "invalid-argument");
  await review(owner, person, "erase", {revision: 2, confirm: true});
  const ref = applications.doc(person.reference);
  assert.equal((await ref.get()).exists, false);
  assert.ok((await ref.collection("cv").get()).empty);
  const logs = await db.collection("recruitmentAudit").get();
  assert.ok(logs.docs.some((d) => d.get("action") === "erase"));
  assert.ok(!JSON.stringify(logs.docs.map((d) => d.data())).includes(person.email));
});

test("expired jobs fail closed, counters throttle and cleanup removes parent and CV", async () => {
  const uid = await user("superadmin");
  const ref = jobs.doc();
  const person = guest(ref.id);
  await ref.set({title: "Fixture", status: "published", closingDate: new Date(1).toISOString()});
  await denied(submit(person, "192.0.2.1"), "failed-precondition");
  await ref.update({closingDate: new Date(Date.now()+day).toISOString()});
  await submit(person, "192.0.2.1");
  await submit(person, "192.0.2.1");
  await submit(person, "192.0.2.1");
  await denied(submit(person, "192.0.2.2"), "resource-exhausted");
  const doc = applications.doc(person.reference);
  await doc.update({expiresAt: Date.now()-1});
  await denied(review(uid, person, "cv"), "not-found");
  await sweep();
  assert.equal((await doc.get()).exists, false);
  assert.equal((await doc.collection("cv").get()).size, 0);
  await ref.delete();
});

test("direct browser reads and writes are denied even with an authenticated token", async () => {
  const base = "http://" + process.env.FIRESTORE_EMULATOR_HOST +
    "/v1/projects/" + project + "/databases/(default)/documents/";
  const tokenUrl = "http://" + process.env.FIREBASE_AUTH_EMULATOR_HOST +
    "/identitytoolkit.googleapis.com/v1/accounts:signUp?key=fake";
  const token = await (await fetch(tokenUrl, {method: "POST", headers: {"Content-Type": "application/json"},
    body: JSON.stringify({returnSecureToken: true})})).json();
  assert.ok(token.idToken);
  await db.doc("users/" + token.localId).set({role: "superadmin", status: "active"});
  for (const path of ["recruitmentAccess/target", "recruitmentApplications/a",
    "recruitmentApplications/a/cv/0", "recruitmentVacancies/job", "recruitmentAudit/a", "recruitmentLimits/a"]) {
    for (const headers of [{}, {Authorization: "Bearer " + token.idToken}]) {
      for (const method of ["GET", "PATCH", "DELETE"]) {
        const response = await fetch(base + path, {method, headers: {...headers, "Content-Type":"application/json"},
          body: method === "PATCH" ? '{"fields":{"enabled":{"booleanValue":true}}}' : undefined});
        assert.equal(response.status, 403, method + " " + path);
      }
    }
  }
});

// REC-02: real emulator accounts and profiles; never use email or client claims as authority.
const checkAccess = (uid) => run("recruitmentAccess", uid, {action: "check"});
const grant = (uid, target, enabled = true) => run("recruitmentAccess", uid,
  {action: enabled ? "grant" : "revoke", uid: target, enabled});

test("legacy superadmin can manage recruitment without mutating the profile or publishing", async () => {
  const uid = await user("superadmin");
  const profile = db.doc("users/" + uid);
  const legacy = {role: "superadmin", profileCompleted: true};
  await profile.set(legacy);
  assert.deepEqual(await checkAccess(uid), {uid, owner: true});
  assert.ok((await list(uid)).items.some((item) => item.status === "draft"));
  const admin = await user("admin");
  await grant(uid, admin);
  assert.deepEqual(await checkAccess(admin), {uid: admin, owner: false});
  await denied(grant(admin, uid));
  await grant(uid, admin, false);
  await denied(checkAccess(admin));
  assert.deepEqual((await profile.get()).data(), legacy);
  assert.ok(!(await open()).some((v) => v.id === seed.id));
});

test("legacy eligibility is absence only: no partial, unapproved or inactive profiles", async () => {
  const uid = await user("superadmin");
  const profile = db.doc("users/" + uid);
  for (const status of [null, "", false, "pending", "under-review", "rejected", "suspended", "blocked", "deleted",
    "banned", "disabled", "inactive", "ACTIVE", "unknown"]) {
    await profile.set({role: "superadmin", status, approvalStatus: "approved"});
    await denied(checkAccess(uid));
    await profile.set({role: "superadmin", status});
    await denied(checkAccess(uid));
  }
  for (const approvalStatus of [null, "", "pending", "rejected", "under-review", "unrecognised"]) {
    await profile.set({role: "superadmin", approvalStatus});
    await denied(checkAccess(uid));
    await profile.update({status: "active"});
    await denied(checkAccess(uid));
  }
  for (const record of [{role:"superadmin", approvalStatus:"approved"},
    {role:"superadmin", banned:true}, {role:"superadmin", status:"active", banned:true},
    {role:"admin"}, {role:"athlete"}, {role:"SuperAdmin"}, {}, {status:"active"}]) {
    await profile.set(record);
    await denied(checkAccess(uid));
  }
  await profile.delete();
  await denied(checkAccess(uid));
  await profile.set({role:"superadmin", status:"active", approvalStatus:"approved"});
  assert.equal((await checkAccess(uid)).owner, true);
});

test("recruitment grants cannot elevate a missing-status admin, a member or a rejected account", async () => {
  const owner = await user("superadmin");
  const uid = await user("admin");
  const profile = db.doc("users/" + uid);
  const ref = db.doc("recruitmentAccess/" + uid);
  for (const bad of [{role:"admin"}, {role:"admin", status:null}, {role:"admin", status:"suspended"},
    {role:"admin", status:"active", approvalStatus:"pending"},
    {role:"admin", status:"active", approvalStatus:"rejected"}, {role:"athlete", status:"active"}]) {
    await profile.set(bad);
    await denied(grant(owner, uid), "failed-precondition");
    await ref.set({enabled:true});
    await denied(list(uid));
    await denied(run("listRecruitmentApplications", uid, {vacancyId:seed.id}));
    await denied(review(uid, guest(seed.id), "cv"));
    await grant(owner, uid, false);
  }
  await profile.set({role:"admin", status:"active", approvalStatus:"approved"});
  for (const enabled of [false, "true", 1, null]) {
    await ref.set({enabled});
    await denied(checkAccess(uid));
  }
  await grant(owner, uid);
  assert.equal((await checkAccess(uid)).owner, false);
  await denied(grant(uid, owner, false));
  await profile.update({role:"athlete"});
  await denied(checkAccess(uid));
  await grant(owner, uid, false);
  assert.equal((await ref.get()).exists, false);
});

test("disabled or deleted Auth users cannot use a valid legacy profile or an admin grant", async () => {
  const owner = await user("superadmin");
  const admin = await user("admin");
  await db.doc("users/" + owner).set({role:"superadmin"});
  await grant(owner, admin);
  for (const uid of [admin, owner]) {
    await adminAuth.updateUser(uid, {disabled: true});
    await denied(checkAccess(uid));
    await denied(list(uid));
    await denied(review(uid, guest(seed.id), "cv"));
    await adminAuth.deleteUser(uid);
    await denied(checkAccess(uid), "unauthenticated");
  }
});

test("revocation uses auth_time, not a newer iat; missing/malformed sessions fail closed", async () => {
  const uid = await user("superadmin");
  await db.doc("users/" + uid).set({role:"superadmin"});
  const callWith = (token) => api.recruitmentAccess.run({auth:{uid, token}, data:{action:"check"}});
  await denied(checkAccess(null), "unauthenticated");
  for (const auth_time of [null, undefined, "invalid", "12345", 0, -1, NaN, Infinity, 1.5]) {
    await denied(callWith({auth_time, role:"superadmin"}), "unauthenticated");
  }
  await adminAuth.revokeRefreshTokens(uid);
  const cutoff = Date.parse((await adminAuth.getUser(uid)).tokensValidAfterTime) / 1000;
  assert.ok(Number.isSafeInteger(cutoff) && cutoff > 1);
  await denied(callWith({auth_time: cutoff - 1, iat: cutoff + 1}), "unauthenticated");
  assert.equal((await callWith({auth_time:cutoff})).owner, true);
  assert.equal((await callWith({auth_time:cutoff + 1})).owner, true);
});

test("cannot grant to a disabled or deleted admin; can always remove a stale grant", async () => {
  const owner = await user("superadmin");
  const uid = await user("admin");
  const ref = db.doc("recruitmentAccess/" + uid);
  await adminAuth.updateUser(uid, {disabled: true});
  await denied(grant(owner, uid), "failed-precondition");
  assert.equal((await ref.get()).exists, false);
  await adminAuth.deleteUser(uid);
  await denied(grant(owner, uid), "failed-precondition");
  await ref.set({enabled:true});
  await grant(owner, uid, false);
  assert.equal((await ref.get()).exists, false);
});

// TGP-REC-03: edit only synthetic jobs inside the guarded demo project.
const closing = (days) => new Date(Date.now() + days * day).toISOString().slice(0,16) + ":00.000Z";
async function liveFixture(uid) {
  const {id: seedId, revision: seedRevision, status, ...fields} = (await list(uid)).items
    .find((job) => job.id === seed.id);
  assert.ok(seedId && seedRevision && status === "draft");
  const job = {...fields, title:"Synthetic vacancy", closingDate:closing(5)};
  const {id} = await save(uid, {...job, id:null, revision:0});
  await transition(uid, id, 1, "published");
  return {...job, id, revision:2, publicationApproved:true};
}
const editLive = (uid, data) => run("editPublishedRecruitmentVacancy", uid, data);
const editsFor = async (id) => (await db.collection("recruitmentAudit")
  .where("vacancyId", "==", id).get()).docs.map((d) => d.data())
  .filter((event) => event.action === "edit-published");

test("published correction keeps the vacancy ID, applicant history, retention and CV bytes", async () => {
  const owner = await user("superadmin");
  const admin = await user("admin");
  await grant(owner, admin);
  const job = await liveFixture(owner);
  const ref = jobs.doc(job.id);
  await ref.update({publishedAt:1234, internal:"not public"});
  const person = guest(job.id);
  const pdf = Buffer.alloc(800000, 32);
  pdf.write("%PDF-1.7\n");
  pdf.write("%%EOF", pdf.length - 5);
  person.cv = pdf.toString("base64");
  await submit(person, "192.0.2.51");
  await review(admin, person, "stage", {stage:"shortlisted", revision:1});
  const candidate = applications.doc(person.reference);
  const before = (await candidate.get()).data();
  const parts = () => candidate.collection("cv").get().then((s) => s.docs.map((d) => d.data()));
  const files = await parts();
  assert.ok(files.length > 1);
  const update = {...job, title:"Updated vacancy", salary:"£54,000 per year", hours:"36 hours",
    description:"New description", responsibilities:"One\nTwo", essentialExperience:"New requirements",
    sponsorship:"Updated sponsorship wording", location:"Remote in the UK", closingDate:closing(8)};
  assert.deepEqual(await editLive(admin, update), {id:job.id, revision:3});
  const stored = (await ref.get()).data();
  assert.equal(stored.status, "published");
  assert.equal(stored.revision, 3);
  assert.equal(stored.updatedBy, admin);
  assert.equal(stored.publishedAt, 1234);
  assert.equal(stored.internal, "not public");
  const {id, revision, publicationApproved, ...advert} = update;
  assert.ok(revision === 2 && publicationApproved);
  assert.deepEqual((await open()).find((job) => job.id === id), {id, ...advert});
  assert.deepEqual((await candidate.get()).data(), before);
  assert.deepEqual(await parts(), files);
  assert.equal((await review(admin, person, "cv")).cv, person.cv);
  assert.equal((await review(admin, person, "view")).stage, "shortlisted");
  const another = guest(id);
  await submit(another, "192.0.2.52");
  assert.equal((await applications.doc(another.reference).get()).get("title"), update.title);
  const rows = await run("listRecruitmentApplications", admin, {vacancyId:id});
  assert.deepEqual(rows.items.map((item) => item.id).sort(), [person.reference, another.reference].sort());
  const logs = await editsFor(id);
  assert.equal(logs.length, 1);
  const [log] = logs;
  assert.equal(log.performedBy, admin);
  assert.equal(log.previousRevision, 2);
  assert.equal(log.revision, 3);
  assert.ok(log.createdAt >= stored.updatedAt);
  assert.equal(log.expiresAt, log.createdAt + 180 * day);
  for (const [name, value] of Object.entries(advert)) {
    assert.deepEqual(log.changes[name], {before:job[name], after:value});
  }
  assert.deepEqual(Object.keys(log.changes).sort(), Object.keys(advert).sort());
  assert.ok(!JSON.stringify(log).includes(person.email) && !JSON.stringify(log).includes(person.reference));
  await denied(transition(admin, id, 2, "closed"), "failed-precondition");
  await transition(admin, id, 3, "closed");
  await denied(submit(guest(id), "192.0.2.53"), "failed-precondition");
  assert.equal((await review(admin, person, "cv")).cv, person.cv);
});

test("published edit enforces sign-in, grant, profile, disabled account and revocation", async () => {
  const owner = await user("superadmin");
  const admin = await user("admin");
  const job = await liveFixture(owner);
  const ref = jobs.doc(job.id);
  const original = (await ref.get()).data();
  const payload = {...job, title:"Corrected title"};
  await denied(editLive(null, payload), "unauthenticated");
  await denied(editLive(await user("athlete"), payload));
  await denied(editLive(admin, payload));
  await grant(owner, admin);
  await grant(owner, admin, false);
  await denied(editLive(admin, payload));
  await grant(owner, admin);
  await db.doc("users/" + admin).update({status:"suspended"});
  await denied(editLive(admin, payload));
  await db.doc("users/" + admin).update({status:"active"});
  await adminAuth.updateUser(admin, {disabled:true});
  await denied(editLive(admin, payload));
  await adminAuth.revokeRefreshTokens(owner);
  await denied(api.editPublishedRecruitmentVacancy.run({
    auth:{uid:owner, token:{auth_time:1}}, data:payload,
  }), "unauthenticated");
  assert.deepEqual((await ref.get()).data(), original);
  assert.deepEqual(await editsFor(job.id), []);
});

test("live editing rejects invalid terms, stale revisions, status injection and non-open adverts", async () => {
  const uid = await user("superadmin");
  const job = await liveFixture(uid);
  const ref = jobs.doc(job.id);
  const before = (await ref.get()).data();
  const edit = (more) => editLive(uid, {...job, title:"Corrected title", ...more});
  for (const invalid of [{revision:0}, {revision:undefined}, {revision:"2"}, {revision:1.5},
    {title:" "}, {description:"a".repeat(10001)}, {salary:null}, {hours:""},
    {closingDate:"2031-02-30T12:00:00.000Z"}, {status:"draft"}, {updatedBy:"spoof"},
    {performedBy:"spoof"}, {id:"../other"}, {revision:-1}]) {
    await denied(edit(invalid), "invalid-argument");
  }
  for (const invalid of [{revision:1}, {revision:3}, {publicationApproved:false},
    {publicationApproved:"true"}, {publicationApproved:undefined}, {closingDate:closing(-1)},
    {closingDate:null}, {closingDate:""}]) {
    await denied(edit(invalid), "failed-precondition");
  }
  await denied(editLive(uid, job), "invalid-argument");
  await denied(edit({title:"   " + job.title + "  "}), "invalid-argument");
  await denied(edit({revision:Number.MAX_SAFE_INTEGER}), "invalid-argument");
  await denied(edit({id:randomUUID()}), "not-found");
  await denied(save(uid, {...job, title:"Bypass via draft"}), "failed-precondition");
  assert.deepEqual((await ref.get()).data(), before);
  for (const status of ["draft", "closed", "archived", "published"]) {
    const fixture = {...before, status, closingDate:closing(status === "published" ? -1 : 2)};
    await ref.set(fixture);
    await denied(edit({closingDate:closing(4)}), "failed-precondition");
    assert.deepEqual((await ref.get()).data(), fixture);
  }
  assert.deepEqual(await editsFor(job.id), []);
});

test("two staff editing the same revision produce one winner and one atomic audit entry", async () => {
  const uid = await user("superadmin");
  const admin = await user("admin");
  await grant(uid, admin);
  const job = await liveFixture(uid);
  const attempts = await Promise.allSettled([uid, admin].map((actor, i) =>
    editLive(actor, {...job, hours:(35+i) + " hours"})));
  assert.equal(attempts.filter((result) => result.status === "fulfilled").length, 1);
  assert.equal(attempts.find((result) => result.status === "rejected").reason.code, "failed-precondition");
  const saved = (await jobs.doc(job.id).get()).data();
  assert.equal(saved.revision, 3);
  assert.equal(saved.hours, (attempts[0].status === "fulfilled" ? "35" : "36") + " hours");
  const logs = await editsFor(job.id);
  assert.equal(logs.length, 1);
  assert.equal(logs[0].performedBy, saved.updatedBy);
  assert.deepEqual(logs[0].changes, {hours:{before:job.hours, after:saved.hours}});
  await denied(editLive(uid, {...job, hours:"40 hours"}), "failed-precondition");
  assert.equal((await editsFor(job.id)).length, 1);
});
