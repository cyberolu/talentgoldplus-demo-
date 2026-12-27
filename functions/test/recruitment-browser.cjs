const {test} = require("node:test");
const assert = require("node:assert/strict");
const {readFileSync: read} = require("node:fs");
const {join} = require("node:path");
const {spawnSync} = require("node:child_process");
const api = require("../lib/index");
const content = (file) => read(join(__dirname, "../../frontend/public", file), "utf8");

test("browser modules parse; DOM IDs, SDK versions, routes and callable exports agree", () => {
  const sdk = content("js/firebase.js");
  for (const [html, js] of [["pages/careers.html","js/careers.js"],
    ["admin/recruitment.html","js/admin/recruitment.js"], [null,"js/recruitment-api.js"]]) {
    const source = content(js);
    const check = spawnSync(process.execPath, ["--input-type=module","--check"], {input:source});
    assert.equal(check.status, 0, check.stderr.toString());
    if (html) {
      const page = content(html);
      assert.ok(page.includes('src="/'+js+'"'));
      for (const [,id] of source.matchAll(/\$\("([^"]+)"\)/g)) {
        assert.ok(page.includes('id="'+id+'"'), "Missing #"+id);
      }
    }
    for (const [,fn] of source.matchAll(/call\("(\w+)"/g)) {
      assert.equal(typeof api[fn]?.run, "function", fn);
    }
    for (const [url] of source.matchAll(/https:\/\/www\.gstatic\.com\/firebasejs\/[^"]+/g)) {
      assert.ok(sdk.includes(url), "Mismatched SDK: "+url);
    }
    assert.doesNotMatch(source,/\.innerHTML|insertAdjacentHTML|localStorage|sessionStorage/);
  }
  assert.match(content("_redirects"), /^\/careers +\/pages\/careers.html 200/m);
  for (const path of ["components/header.html","components/footer.html"]) {
    assert.match(content(path),/data-link="careers"/);
  }
  assert.match(content("admin/index.html"),/recruitment\.html/);
  assert.match(content("legal/privacy.html"),/id="recruitment"/);
});

test("every rendered admin sidebar links to recruitment; its shell starts locked", () => {
  const desk = content("admin/recruitment.html");
  for (const name of ["index", "approvals", "approved-content", "archived-content",
    "reports", "users", "recruitment"]) {
    const menu = content("admin/" + name + ".html").match(/<nav class="admin-menu"[^>]*>([\s\S]*?)<\/nav>/);
    assert.ok(menu, name);
    assert.equal(menu[1].match(/href="\/admin\/recruitment\.html"/g)?.length, 1, name);
  }
  for (const cls of ["admin-layout", "admin-sidebar", "admin-main", "admin-topbar", "admin-logout"]) {
    assert.ok(desk.includes('class="' + cls + '"'), cls);
  }
  for (const id of ["recruitmentNav", "desk", "recovery", "access", "candidate"]) {
    assert.match(desk, new RegExp('<[^>]+id="' + id + '"[^>]* hidden[ >]'));
  }
  assert.match(desk, /href="\/admin\/recruitment.html"[^>]*aria-current="page"/);
  assert.match(desk, /href="\/css\/admin.css"/);
  assert.match(desk, /src="\/js\/admin\/admin-mobile-nav.js"/);
  assert.doesNotMatch(desk, /src="[^"]*\/admin.js"/);
  assert.match(content("admin/index.html"), /href="\/admin\/recruitment.html" class="admin-dashboard-action"/);
});

test("callable errors distinguish missing session, staff denial, validation and network faults", async () => {
  // Exercise the actual browser adapter in Node with just the remote SDK imports replaced.
  const source = content("js/recruitment-api.js").replace(/^import .*;$/gm, "");
  const stub = `
    const functions = {};
    const httpsCallable = (_, name) => async data => {
      if (name === "ok") return {data};
      throw {code: "functions/" + name, message: "fixture detail"};
    };
  `;
  const {call} = await import("data:text/javascript;base64," + Buffer.from(stub + source).toString("base64"));
  assert.equal((await call("ok", {owner:false})).owner, false);
  for (const code of ["permission-denied", "unauthenticated"]) {
    await assert.rejects(call(code), (error) => {
      assert.equal(error.code, "functions/" + code);
      assert.equal(error.denied, true);
      assert.doesNotMatch(error.message, /fixture detail/);
      if (code === "permission-denied") {
        assert.match(error.message, /permission/i);
        assert.doesNotMatch(error.message, /sign in|log in/i);
      } else {
        assert.match(error.message, /sign in again/i);
      }
      return true;
    });
  }
  await assert.rejects(call("failed-precondition"), /fixture detail/);
  await assert.rejects(call("unavailable"), (error) => {
    assert.ok(!error.denied);
    assert.doesNotMatch(error.message, /fixture detail|sign in|permission/i);
    return true;
  });
});

test("admin screen separates anonymous, denied, granted and owner access and clears revoked data", async () => {
  const source = content("js/admin/recruitment.js").replace(/^import .*;$/gm, "");
  for (const role of ["guest", "denied", "admin", "superadmin"]) {
    const nodes = new Map();
    const $ = (id) => {
      if (!nodes.has(id)) nodes.set(id, {
        hidden:true, value:"", textContent:"", children:[], focus(){},
        replaceChildren(...items) { this.children = items; },
        append(...items) { this.children.push(...items); },
      });
      return nodes.get(id);
    };
    const user = role === "guest" ? null : {uid:"fixture"};
    let observer;
    let revoked = false;
    const requests = [];
    const invoke = async (name) => {
      requests.push(name);
      if (role === "denied" || revoked) throw Object.assign(Error("Access denied"), {denied:true});
      if (name === "recruitmentAccess") return {uid:user.uid, owner:role === "superadmin"};
      return {items:[]};
    };
    require("node:vm").runInNewContext(source, {
      auth:{currentUser:user}, onAuthStateChanged: (_, cb) => { observer = cb; },
      el:(tag, text) => ({tag,text}), $, invoke,
      window:{addEventListener(){}}, document:{querySelector:()=>null},
    });
    await observer(user);
    if (!user) {
      assert.deepEqual(requests, []);
      assert.equal($("feedback").children.at(-1).href, "/login");
      assert.equal($("recovery").hidden, true);
    } else if (role === "denied") {
      assert.deepEqual(requests, ["recruitmentAccess"]);
      assert.equal($("feedback").textContent, "Access denied");
      assert.equal($("recovery").hidden, false);
    } else {
      assert.deepEqual(requests, ["recruitmentAccess", "listRecruitmentAdminVacancies"]);
      assert.equal($("desk").hidden, false);
      assert.equal($("recruitmentNav").hidden, false);
      assert.equal($("access").hidden, role !== "superadmin");
      $("candidate").hidden = false;
      $("candidate").append("Synthetic candidate");
      $("target").value = "fixture UID";
      revoked = true;
      await $("refresh").onclick();
      assert.equal($("recovery").hidden, false);
      assert.equal($("target").value, "");
      assert.equal($("candidate").children.length, 0);
      assert.equal($("work").children.length, 0);
    }
    for (const id of ["desk","recruitmentNav","access","candidate"]) assert.equal($(id).hidden, true, id);
  }
});
