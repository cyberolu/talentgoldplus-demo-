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
