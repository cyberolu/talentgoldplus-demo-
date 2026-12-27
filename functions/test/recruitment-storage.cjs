const test = require("node:test");
const assert = require("node:assert/strict");
const project = "demo-tgp-rec";
const host = process.env.FIREBASE_STORAGE_EMULATOR_HOST || process.env.STORAGE_EMULATOR_HOST?.replace("http://", "");
const auth = process.env.FIREBASE_AUTH_EMULATOR_HOST;
if (process.env.GCLOUD_PROJECT !== project || ![host, auth].every((v) => /^127\.0\.0\.1:\d+$/.test(v))) {
  throw Error("Use the demo-tgp-rec Auth and Storage emulators only.");
}

test("no Firebase Storage CV namespace for browser uploads or downloads", async () => {
  const url = "http://" + auth + "/identitytoolkit.googleapis.com/v1/accounts:signUp?key=demo";
  const {idToken} = await (await fetch(url, {method: "POST", headers: {"Content-Type": "application/json"},
    body: JSON.stringify({returnSecureToken: true})})).json();
  assert.ok(idToken);
  const api = "http://" + host + "/v0/b/" + project + ".appspot.com/o";
  const name = encodeURIComponent("recruitment/example/cv.pdf");
  for (const headers of [{}, {Authorization: "Bearer " + idToken}]) {
    const put = await fetch(api + "?name=" + name + "&uploadType=media", {
      method: "POST", headers: {...headers, "Content-Type": "application/pdf"},
      body: "%PDF-1.4\nTest\n%%EOF",
    });
    assert.equal(put.status, 403, (await put.text()).slice(0,200));
    const get = await fetch(api + "/" + name + "?alt=media", {headers});
    assert.equal(get.status, 403, (await get.text()).slice(0,200));
  }
});
