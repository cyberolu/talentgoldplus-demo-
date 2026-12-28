import {auth} from "../firebase.js";
import {onAuthStateChanged, signOut} from "https://www.gstatic.com/firebasejs/12.13.0/firebase-auth.js";
import {$, el, button, date, details, call as invoke} from "../recruitment-api.js";

const feedback = $("feedback");
const work = $("work");
const candidate = $("candidate");
const desk = $("desk");
let active;
let session = 0;
let accountUid;
async function call(name, data) {
  const started = session;
  let result;
  try {
    result = await invoke(name, data);
  } catch (error) {
    if (started !== session || auth.currentUser?.uid !== accountUid) {
      throw Error("Account changed. Reload recruitment.");
    }
    throw error;
  }
  if (started !== session || auth.currentUser?.uid !== accountUid) {
    throw Error("Account changed. Reload recruitment.");
  }
  return result;
}
const nextStage = {draft: "published", published: "closed", closed: "archived"};
const actions = {draft: "Publish", published: "Close vacancy", closed: "Archive"};
const stages = ["received", "reviewing", "shortlisted", "interview", "offered", "rejected", "withdrawn"];
const eligibility = {authorised: "Has UK work authorisation", sponsorship: "Needs sponsorship", unsure: "Unsure"};

function clear() {
  candidate.replaceChildren();
  candidate.hidden = true;
  work.replaceChildren();
  active = null;
}

function lock() {
  document.querySelector('.admin-mobile-toggle[aria-expanded="true"]')?.click();
  clear();
  desk.hidden = true;
  $("access").hidden = true;
  $("access").open = false;
  $("target").value = "";
  $("recruitmentNav").hidden = true;
  $("account").textContent = "";
  $("recovery").hidden = true;
}

function accessError(error) {
  lock();
  feedback.textContent = error.message;
  $("recovery").hidden = false;
  feedback.focus();
}

function task(handler) {
  return async (event) => {
    event?.preventDefault();
    if (desk.inert) return;
    const previous = session;
    desk.inert = true;
    feedback.textContent = "Please wait…";
    try {
      await handler();
      if (previous === session && feedback.textContent === "Please wait…") feedback.textContent = "";
    } catch (error) {
      if (previous !== session) return;
      if (error.denied) {
        accessError(error);
        return;
      }
      feedback.textContent = error.message;
      feedback.focus();
    } finally {
      if (previous === session) {
        desk.inert = false;
        if (active) {
          active.focus();
          active = null;
        }
      }
    }
  };
}

function controls(...nodes) {
  const div = el("div");
  div.className = "actions";
  div.append(...nodes);
  return div;
}

async function vacancies(after = null) {
  clear();
  const page = await call("listRecruitmentAdminVacancies", {after});
  work.append(el("h2", "Vacancies"));
  for (const job of page.items) {
    const card = el("article");
    card.className = "panel";
    const expired = job.status === "published" && !(Date.parse(job.closingDate) > Date.now());
    card.append(el("strong", expired ? "Deadline passed · close vacancy" : job.status.toUpperCase()),
      el("h3", job.title), el("p", job.closingDate ? "Closes " + date(job.closingDate) : "No closing date set"));
    const advert = el("details");
    advert.append(el("summary", "Preview advert"), details(job));
    card.append(advert);
    const bar = controls();
    if (job.status === "draft") bar.append(button("Edit draft", () => edit(job), "quiet"));
    else bar.append(button("Applications", task(() => applicants(job))));
    if (job.status === "published" && !expired) {
      bar.append(button("Edit vacancy", () => edit(job, after), "quiet"));
    }
    if (nextStage[job.status]) {
      bar.append(button(actions[job.status], task(async () => {
        const publish = job.status === "draft";
        if (publish && !(Date.parse(job.closingDate) > Date.now())) {
          throw Error("Edit the draft and set a future deadline before publishing.");
        }
        const message = publish ? "I confirm the job description, pay, hours, sponsorship terms, closing date and applicant notice are approved. Publish now?" :
          actions[job.status] + "?";
        if (!confirm(job.title + "\n" + message)) return;
        await call("changeRecruitmentVacancyStatus", {id: job.id, revision: job.revision,
          status: nextStage[job.status], publicationApproved: publish});
        await vacancies(after);
      }), job.status === "draft" ? "" : "quiet"));
    }
    card.append(bar);
    work.append(card);
  }
  if (page.after) work.append(button("Next vacancies", task(() => vacancies(page.after))));
  active = work;
}

function edit(job = {}, after = null) {
  clear();
  const live = job.status === "published";
  const form = el("form");
  form.className = "panel";
  const heading = live ? "Edit vacancy" : job.id ? "Edit draft" : "Create vacancy";
  form.append(el("h2", heading), el("p", live ?
    "Saving updates the public advert immediately. Existing applications and CVs stay attached. " +
    "Applicants will not be notified automatically." :
    "Use one line per responsibility or requirement. Saving does not publish the advert."));
  const labels = new Map();
  for (const [name, label, limit] of [["title", "Job title", 200], ["location", "Location", 300],
    ["salary", "Salary and conditions", 500], ["hours", "Hours", 200],
    ["description", "Role description", 10000], ["responsibilities", "Key responsibilities", 6000],
    ["essentialExperience", "Essential experience", 6000], ["sponsorship", "Sponsorship wording", 2000],
    ["closingDate", "Closing date and time (your local time)", 0]]) {
    labels.set(name, label);
    const row = el("label", label);
    const input = el(limit > 300 ? "textarea" : "input");
    if (!limit) {
      input.type = "datetime-local";
      input.required = live;
      if (job.closingDate) {
        const value = new Date(job.closingDate);
        input.value = new Date(+value - value.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
      }
    } else {
      input.value = job[name] || "";
      input.required = true;
      input.maxLength = limit;
      if (input.tagName === "TEXTAREA") input.rows = limit >= 6000 ? 6 : 3;
    }
    input.name = name;
    row.append(input);
    form.append(row);
  }
  const save = el("button", live ? "Save changes" : "Save draft");
  save.type = "submit";
  form.append(controls(save, button("Cancel", task(() => vacancies(after)), "quiet")));
  form.onsubmit = task(async () => {
    const data = Object.fromEntries(new FormData(form));
    data.closingDate = data.closingDate ? new Date(data.closingDate).toISOString() : null;
    if (live) {
      if (!(Date.parse(data.closingDate) > Date.now())) throw Error("Choose a future closing date and time.");
      const changed = [];
      for (const [name, label] of labels) {
        data[name] = data[name].trim();
        if (data[name] !== job[name]) changed.push(label);
      }
      if (!changed.length) throw Error("Change at least one field before saving.");
      const summary = "Changes to: " + changed.join(", ") + ".\nCloses " + date(data.closingDate);
      if (!confirm(job.title + "\n" + summary +
        "\nI confirm these changes are approved. Update the live advert now?")) return;
      await call("editPublishedRecruitmentVacancy", {...data, id: job.id, revision: job.revision,
        publicationApproved: true});
      await vacancies(after);
      feedback.textContent = "Vacancy updated. The changes are live.";
    } else {
      await call("saveRecruitmentVacancy", {...data, id: job.id || null, revision: job.revision || 0});
      await vacancies(after);
      feedback.textContent = "Draft saved. It is not public.";
    }
  });
  work.append(form);
  form.elements.namedItem("title").focus();
}

async function applicants(job, after = null) {
  clear();
  const page = await call("listRecruitmentApplications", {vacancyId: job.id, after});
  work.append(el("h2", job.title), el("p", "Select an applicant to review their details."));
  if (!page.items.length) work.append(el("p", "No current applications on this page."));
  for (const a of page.items) {
    const row = el("article");
    row.className = "panel";
    row.append(el("strong", a.name), el("p", a.stage + " · " + date(a.submittedAt)),
      el("p", "Reference: " + a.id), button("Review", task(() => review(job, a, after)), "quiet"));
    work.append(row);
  }
  if (after) work.append(button("First page", task(() => applicants(job)), "quiet"));
  if (page.after) work.append(button("Next applicants", task(() => applicants(job, page.after))));
  active = work;
}

async function review(job, person, after) {
  candidate.hidden = true;
  candidate.replaceChildren();
  const request = (action, data = {}) => call("reviewRecruitmentApplication",
    {id: person.id, vacancyId: job.id, action, ...data});
  const a = await request("view");
  candidate.append(button("Close details", () => {
    candidate.hidden = true;
    candidate.replaceChildren();
    work.focus();
  }, "quiet"), el("h2", a.name), el("p", a.email), el("p", "Reference: " + person.id),
  el("p", eligibility[a.work]), el("h3", "Experience"), el("p", a.experience),
  el("h3", "Covering letter"), el("p", a.letter), el("p", "Access expires " + date(a.expiresAt)),
  el("p", "Treat all CVs as untrusted. Scan downloads before opening and delete local copies after review."));
  candidate.append(button("Download PDF CV", task(async () => {
    const file = await request("cv");
    const bytes = Uint8Array.from(atob(file.cv), (v) => v.charCodeAt(0));
    const url = URL.createObjectURL(new Blob([bytes], {type: "application/octet-stream"}));
    const link = el("a");
    link.href = url;
    link.download = "candidate-cv.pdf";
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 30000);
  }), "quiet"));
  const label = el("label", "Application stage");
  const select = el("select");
  for (const stage of stages) select.add(new Option(stage[0].toUpperCase() + stage.slice(1), stage));
  select.value = a.stage;
  select.disabled = a.stage === "withdrawn";
  label.append(select);
  candidate.append(label, controls(button("Update stage", task(async () => {
    if (select.value === a.stage) return;
    if (select.value === "withdrawn" && !confirm("Record withdrawal? This is final.")) return;
    await request("stage", {revision: a.revision, stage: select.value});
    await applicants(job, after);
    feedback.textContent = "Stage updated. No email was sent.";
  })), button("Erase application and CV", task(async () => {
    if (!confirm("Permanently erase the application and CV for " + person.id + "? This cannot be undone.")) return;
    await request("erase", {revision: a.revision, confirm: true});
    await applicants(job, after);
    feedback.textContent = "Application and CV erased.";
  }), "danger")));
  candidate.hidden = false;
  active = candidate;
}

$("new").onclick = () => edit();
$("refresh").onclick = task(() => vacancies());
async function logout() {
  session++;
  lock();
  feedback.textContent = "Signing out…";
  try {
    await signOut(auth);
    location.replace("/login");
  } catch {
    accessError(Error("Sign out failed. Please try again."));
  }
}
$("logout").onclick = logout;
$("switchAccount").onclick = logout;
for (const action of ["grant", "revoke"]) {
  $(action).onclick = task(async () => {
    const uid = $("target").value.trim();
    if (!uid || !confirm(action.toUpperCase() + " recruitment access for " + uid + "?")) return;
    await call("recruitmentAccess", {action, uid, enabled: action === "grant"});
    $("target").value = "";
    feedback.textContent = "Recruitment permissions updated.";
  });
}

onAuthStateChanged(auth, async (user) => {
  if (session && accountUid !== user?.uid) {
    session++;
    lock();
    location.reload();
    return;
  }
  accountUid = user?.uid;
  const current = ++session;
  lock();
  desk.inert = false;
  if (!user) {
    feedback.replaceChildren("Sign in to check recruitment access. ");
    const link = el("a", "Sign in");
    link.href = "/login";
    feedback.append(link);
    return;
  }
  try {
    const actor = await call("recruitmentAccess", {action: "check"});
    if (current !== session) return;
    $("account").textContent = user.email || actor.uid;
    $("recruitmentNav").hidden = false;
    $("access").hidden = actor.owner !== true;
    desk.hidden = false;
    await task(() => vacancies())();
  } catch (err) {
    if (current === session) accessError(err);
  }
});


// Do not restore CVs or candidate details from the browser back/forward cache.
window.addEventListener("pagehide", () => {
  session++;
  lock();
});
window.addEventListener("pageshow", (event) => {
  if (event.persisted) location.reload();
});
