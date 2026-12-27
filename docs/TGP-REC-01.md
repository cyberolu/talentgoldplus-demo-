# TGP-REC-01: recruitment

## Use

* Public: /careers, linked from the header and footer. No membership required.
  Guests receive a reference on screen, not a confirmation email. Retrying the
  same submission with its original reference does not overwrite a record.
* Staff: Admin dashboard > Recruitment (/admin/recruitment.html). Active
  superadmins can grant or revoke an active administrator by Firebase UID.
  Ordinary admin status alone is not sufficient. Role changes, suspension and
  account deletion remove the grant. Check that staff accounts are individual,
  not shared. Revoke access when duties change.
* Opening the authorised vacancy list imports seed-vacancy.json once if absent,
  as an editable draft. Check the original brief against the branch copy,
  particularly title, salary, hours and sponsorship. Import never publishes.
  Save a future deadline and explicitly confirm approval to publish. Input uses
  the operator's local time; displays use UK time. The server rejects submissions
  at or after the deadline. Close and then archive when finished. Published
  adverts cannot be edited in place; use a fresh draft for a corrected advert.
* Select Applications to review, download, change stage or erase. Withdrawal is
  a stage, not immediate deletion. Verify identity before acting on a rights
  request. Use confirmed erasure to remove both the record and CV early.
  Stage changes do not send emails. Do not put applicant data into member records.

## Controls and operations

The function entry point exports eight callables and purgeRecruitmentData.
Public reads return only open adverts. All staff calls check live account,
role, status and recruitment permissions. Changes use revision checks. Browser
access to recruitment collections is denied by rules, including CV documents.
PDFs up to 2 MiB are split into at most three private Firestore documents,
created and erased transactionally with their parent. No Firebase Storage
download URL, original filename or profile attachment is created. This design
trades Firestore storage and callable transfer costs for atomic cleanup.

The guest endpoint validates the notice, honeypot, fields and PDF envelope.
Fixed 15-minute limits are 4 per email, 12 per IP and 150 overall. The keys
use a window-specific HMAC. These limits do not verify mailbox ownership or
prevent distributed attacks. Check proxy IP handling and shared networks in
staging. Monitor throttling and costs; evaluate bot challenges before launch.
PDF checks are not antivirus. Treat downloads as untrusted; configure scanning
and managed access before real intake. Remove downloaded copies separately.

The proposed retention clock starts at submission, not vacancy closure.
Staff access expires after 180 days. Audit entries expire 180 days after
each event, counters after 24 hours. The hourly sweep deletes expired data
in bounded batches, including all CV chunks. Monitor schedule failures and
backlogs. Manual erasure does not scrub audit references, backups, external
logs or staff downloads. Review retention, lawful basis, contact address,
processor settings, rights handling and backup disposal with the data owner.
This is a technical policy, not a compliance sign-off.

## Verify without releasing

Run scripts/verify-recruitment.ps1 from PowerShell with Node 22, npm and
Java 21 available. It installs locked Functions dependencies, compiles,
runs unit and browser contract tests, then starts disposable Auth, Firestore
and Storage emulators using Firebase CLI 14.27.0 and demo-tgp-rec.
The fixtures refuse non-local services. The emulator suites exercise the
exported handlers with constructed callable contexts and test rules via REST.
They do not test deployed HTTP routing, live sign-in or the actual scheduler.

Before release, use a separately approved staging environment to check real
Firebase sign-in and sign-out, navigation and redirects, guest submission,
denied direct access, permission revocation, downloads and scheduled cleanup.
Confirm rules, functions, schedule and frontend are all included in any
approved release. Do not use real applicant data in tests.
