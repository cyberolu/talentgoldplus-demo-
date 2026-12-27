import {functions} from "./firebase.js";
import {httpsCallable} from "https://www.gstatic.com/firebasejs/12.13.0/firebase-functions.js";

export async function call(name, data = {}) {
  try {
    return (await httpsCallable(functions, name)(data)).data;
  } catch (error) {
    if (error.code === "functions/unauthenticated") {
      throw Object.assign(Error("Your session is no longer valid. Sign out and sign in again."),
        {denied: true, code: error.code});
    }
    if (error.code === "functions/permission-denied") {
      throw Object.assign(Error("Access denied. This account does not have recruitment permission. " +
        "Contact a superadmin if you need access."), {denied: true, code: error.code});
    }
    if (["functions/invalid-argument", "functions/failed-precondition",
      "functions/not-found", "functions/resource-exhausted"].includes(error.code)) {
      throw Error(error.message);
    }
    throw Error("Unable to complete this request. Check your connection and try again.");
  }
}

export const $ = (id) => document.getElementById(id);
export function el(tag, text) {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  return node;
}
export function button(label, handler, style = "") {
  const node = el("button", label);
  node.type = "button";
  node.className = style;
  node.onclick = handler;
  return node;
}
export const date = (value) => new Date(value).toLocaleString("en-GB", {
  timeZone: "Europe/London", dateStyle: "long", timeStyle: "short"
}) + " UK time";

export function details(v) {
  const box = el("div");
  for (const [name, text] of [["Salary", v.salary], ["Hours", v.hours], ["Location", v.location],
    ["Closing date", v.closingDate ? date(v.closingDate) : "Not set"]]) {
    const row = el("p");
    row.append(el("strong", name + ": "), document.createTextNode(text));
    box.append(row);
  }
  box.append(el("p", v.description));
  for (const [label, list] of [["Key responsibilities", v.responsibilities],
    ["Essential experience", v.essentialExperience]]) {
    const ul = el("ul");
    for (const line of list.split("\n").filter(Boolean)) ul.append(el("li", line));
    box.append(el("h3", label), ul);
  }
  box.append(el("h3", "Sponsorship"), el("p", v.sponsorship));
  return box;
}
