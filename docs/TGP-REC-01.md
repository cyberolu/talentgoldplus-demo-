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
  at or after the deadline. Close and then archive when finished.
* **TGP-REC-03:** For a published advert before its deadline, select **Edit
  vacancy**, review the existing terms and choose **Save changes**. Confirm the
  approved changes and UK deadline. The advert stays published under the same
  ID. Corrections can change pay, hours, wording and the future deadline.
  Closing, archiving and expiry cannot be reversed by editing. For a different
  role, create a new vacancy instead. Existing applications keep the title at
  submission, stage, original retention period and CV. Contact affected
  applicants separately if needed; saving does not notify them.
* The editPublishedRecruitmentVacancy staff callable checks the live grant,
  role, published status, future deadlines, approval and exact revision. A
  conflict leaves the edit form intact: copy any changes, reload the latest
  advert and review again rather than overwriting it. The transaction also
  creates a private edit-published audit event with vacancy ID, actor, time,
  old/new revisions and before/after values for changed advert fields only.
  Existing 180-day audit expiry applies. Do not put personal details in adverts.
* Release the new callable before the admin JavaScript. No profile migration,
  permissions, rules, application backfill or status changes are needed.
* Select Applications to review, download, change stage or erase. Withdrawal is
  a stage, not immediate deletion. Verify identity before acting on a rights
  request. Use confirmed erasure to remove both the record and CV early.
  Stage changes do not send emails. Do not put applicant data into member records.

## Controls and operations

The function entry point exports nine callables and purgeRecruitmentData.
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

## TGP-REC-02: recruitment access

A verified callable token identifies the caller; it does not confer staff rights.
The original recruitment gate required an explicit active status even for the
legacy superadmin schema. The existing rules and auth-state.js accommodate
missing status, while registration starts pending and approve-user-account.ts
sets active/approved. The general requireAdmin helper checks role only.
Recruitment therefore keeps its own stricter, server-side gate.

* Read the authenticated UID's live Auth account and users/{uid} profile on
  every staff request. Reject disabled/deleted accounts, missing profiles,
  invalid sign-in times and sessions older than the Auth revocation cutoff.
  Do not use a token refresh time, display name, email or client-supplied role.
* Only an exact superadmin with **neither** status **nor** approvalStatus gets
  the legacy exception. All other staff require status = active. If present,
  approvalStatus must equal approved and banned must be false. Null, empty,
  unknown or explicitly inactive values never qualify.
* An admin additionally needs recruitmentAccess/{uid}.enabled === true.
  Only a qualifying superadmin can manage grants. Grant targets must be active
  admins with an enabled Auth account. Revocation works even after deletion.
  The dashboard link is navigation only; it does not grant access.
* No migration, profile writes, rules changes or publication are required.
  Signed-out users see a login link. A session error calls for signing in
  again. A permission refusal asks the user to contact a superadmin instead.
  A denial during review clears applicant details and hides staff controls.

After approval, release only the six staff callables that use the shared gate
and the reviewed frontend through its existing hosting pipeline. No rules,
guest intake, purge job or vacancy publication are part of this fix. Check the
signed-in UID against the expected profile if access is still denied. Do not
change a live profile just to make this check pass.
