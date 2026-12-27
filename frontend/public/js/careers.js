import {$, el, button, date, details, call} from "./recruitment-api.js";

const form = $("application");
const list = $("vacancies");
const notice = $("feedback");
let vacancyId;
let reference;

function apply(job) {
  vacancyId = job.id;
  reference = crypto.randomUUID();
  $("role").textContent = job.title;
  $("details").replaceChildren(details(job));
  $("result").textContent = "";
  list.hidden = notice.hidden = true;
  $("apply").hidden = false;
  $("role").focus();
}

$("back").onclick = () => {
  if ([...form.elements].some((field) => field.name && field.value && field.type !== "checkbox") &&
      !confirm("Discard this application and return to the list?")) return;
  form.reset();
  $("apply").hidden = true;
  list.hidden = notice.hidden = false;
  notice.focus();
};

async function load() {
  notice.textContent = "Checking open positions…";
  try {
    const roles = await call("listRecruitmentVacancies");
    notice.textContent = roles.length ? "Choose a role to see the full advert and apply." :
      "We have no open vacancies at the moment. Please check back here for new roles.";
    list.replaceChildren();
    for (const job of roles) {
      const card = el("article");
      card.className = "panel";
      card.append(el("h2", job.title), el("strong", job.location + " · " + job.hours),
        el("p", job.salary), el("p", job.description), el("p", "Closes " + date(job.closingDate)),
        button("View role and apply", () => apply(job)));
      list.append(card);
    }
  } catch {
    notice.replaceChildren("Vacancies could not be loaded. ", button("Try again", load, "quiet"));
  }
}

form.onsubmit = async (event) => {
  event.preventDefault();
  const submit = form.querySelector("button[type=submit]");
  if (submit.disabled) return;
  const result = $("result");
  const values = Object.fromEntries(new FormData(form));
  const file = values.cv;
  if (!file.size || file.size > 2 * 1024 * 1024 || !/\.pdf$/i.test(file.name)) {
    result.textContent = "Choose a PDF no larger than 2 MiB.";
    result.focus();
    return;
  }
  submit.disabled = $("back").disabled = true;
  result.textContent = "Sending your application…";
  try {
    const cv = await new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onerror = () => reject(Error("Could not read your CV. Please select it again."));
      reader.onload = () => resolve(reader.result.split(",")[1]);
      reader.readAsDataURL(file);
    });
    const receipt = await call("submitRecruitmentApplication", {
      ...values, cv, vacancyId, reference, acknowledged: values.acknowledged === "on", notice: "rec-01"
    });
    form.reset();
    $("apply").hidden = true;
    $("confirmation").textContent = $("role").textContent + " · Reference: " + receipt.reference;
    $("receipt").hidden = false;
    $("receipt").focus();
  } catch (error) {
    result.textContent = error.message;
    result.focus();
  } finally {
    submit.disabled = $("back").disabled = false;
  }
};
load();
