const {test} = require("node:test");
const assert = require("node:assert/strict");
const {validateCV, maxBytes, validateGuest} = require("../lib/recruitment/intake");
const {accepting, vacancyFields} = require("../lib/recruitment/vacancies");
const {randomUUID} = require("node:crypto");
const seed = require("../src/recruitment/seed-vacancy.json");
const draft = {...seed, responsibilities: seed.responsibilities.join("\n"),
  essentialExperience: seed.essentialExperience.join("\n")};

test("draft needs no deadline; time is canonical and deadline is exclusive", () => {
  assert.equal(vacancyFields({...draft, closingDate: null}).closingDate, null);
  assert.equal(vacancyFields(draft).closingDate, seed.closingDate);
  assert.equal(seed.closingDate, "2027-01-31T23:59:00.000Z");
  const closingDate = "2031-05-10T23:00:00.000Z";
  const role = {...draft, status: "published", closingDate};
  assert.equal(accepting(role, Date.parse(closingDate) - 1), true);
  assert.equal(accepting(role, Date.parse(closingDate)), false);
  assert.equal(accepting({...role, status: "closed"}, 1), false);
  for (const invalid of ["2031-02-30T23:00:00.000Z", "2031-05-01", "tomorrow"]) {
    assert.throws(() => vacancyFields({...draft, closingDate: invalid}));
  }
  assert.equal(vacancyFields({...role, updatedBy: "secret"}).updatedBy, undefined);
});

test("server checks PDF content and keeps each part under Firestore limits", () => {
  const encode = (s) => Buffer.from(s).toString("base64");
  for (const s of ["plain text", "%PDF-1.4\n/OpenAction\n%%EOF", "%PDF-1.7\n",
    "%PDF-1.7\n/EmbeddedFile\n%%EOF", "%PDF-1.4\n%%EOFjunk"]) {
    assert.throws(() => validateCV(encode(s)));
  }
  const pdf = Buffer.alloc(maxBytes, 32);
  pdf.write("%PDF-1.7\n");
  pdf.write("%%EOF", pdf.length - 5);
  const parts = validateCV(pdf.toString("base64"));
  assert.equal(parts.length, 3);
  assert.ok(parts.every((p) => p.length < 1024 * 1024));
  assert.deepEqual(Buffer.concat(parts), pdf);
  assert.throws(() => validateCV(Buffer.concat([pdf, Buffer.from("\n")]).toString("base64")));
});

test("guest fields are allowlisted; no forged decision, traversal or stale notice", () => {
  const data = {reference: randomUUID(), vacancyId: seed.id, email: "Test@example.org",
    name: "Test", letter: "Letter", experience: "Experience", acknowledged: true,
    work: "unsure", notice: "rec-01", stage: "offered", expiresAt: Infinity};
  const candidate = validateGuest(data);
  assert.equal(candidate.email, "test@example.org");
  assert.equal(candidate.stage, undefined);
  assert.equal(candidate.expiresAt, undefined);
  for (const bad of [{vacancyId: "../users"}, {acknowledged: false}, {name: " "},
    {notice: "old"}, {email: "bad"}, {work: "unknown"}, {website: "spam"},
    {reference: "fake"}, {letter: "x".repeat(6001)}]) {
    assert.throws(() => validateGuest({...data, ...bad}));
  }
});
