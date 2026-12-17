# Entry tracking and AllStaff payroll activation

Owner requirements (December 15 and 17, 2026):

- Every specific URL has a track tied to its group, so it is always measured.
- We can see commissions and the URL each person came in through, across everything the repo offers.
- Paid enrollments through a link are **tagged** with the link's group; the entry never decides where a member is filed.
- AllStaff staff on AllStaff's eligibility file pay through **payroll deduction**. They activate with the **HR-assigned employee ID plus date of birth**, and we send AllStaff a **delta file** of who confirmed.
- The **card checkout at /AllStaff stays open** beside activation, for anyone not on payroll.

## Rx sites

`convex/lib/rxSites.ts` lists the AssureVantage Rx sites (`/MMARX`, `/AllStaff`). Each entry holds the path, the advisor rep code, an optional client co-brand, an optional member group and an optional `activation`. The Rx pages read the site from the address.

| Path | Advisor code | Member group | Payroll activation |
| --- | --- | --- | --- |
| `/MMARX` | 100701 (Chantal Raineri) | none: members join AssureVantage's direct group | no |
| `/AllStaff` | none yet | `ALLSTAFFRX` (AllStaff Payroll account) | yes: `/AllStaff/activate` |

Create AllStaff's group on a deployment (idempotent):

```
npx convex run admin/launchSites:configureRxSiteGroup '{"site":"allstaff"}'
```

The group uses direct billing and has no list billing. Without a contracted rate, list-bill invoices fall back to the dental plan's default rates. Enter the payroll-deduction rate before enabling list billing. Set AllStaff's broker on Hierarchy when it is known; until then nothing is credited.

## Entry tracking

Every enrollment records `entry` (`convex/lib/entryTracking.ts`) on `enrollmentSessions` and `memberProfiles`. The entry holds:

- the landing URL;
- the tracking code;
- the external referrer (host and path only);
- UTM tags;
- the Rx site and group the link belongs to.

| Step | Where |
| --- | --- |
| Landing recorded in the `ideal_entry` cookie (90 days) | `RepVisitTracker` (browser); `proxy.ts` for rep vanity URLs |
| Cookie → Stripe metadata `entry` | `api/stripe/checkout` |
| Metadata → session and member, group resolved | Stripe webhook → `enrollment/sessions`, `enrollment/members` |
| Payroll activation → member | `groupActivation.activate` |

A deliberate link (code, UTM tags or an Rx site) replaces an older one. Browsing, typing the address, or returning from Stripe or sign-in never does. Rx site page views are logged in `repLinkVisits` with `source: "group_site"`, the site, its group and its advisor code.

Where staff see it:

- **Admin → Insights → "Where members came in"**: visits, paid enrollments and payroll activations per link.
- **User Audit**: per member, "Came In Through", code, the link's group, referrer, campaign and "Confirmed Online".

Commissions are unchanged: the rep code (or the group's broker for eligibility members) still drives `commissionPayables`.

## AllStaff payroll activation

1. **Import the flat file.** AllStaff's file goes through Eligibility Files / Employer Intake into the `ALLSTAFFRX` group. Each row becomes an `eligible` member with `groupMemberId` = HR ID and `dateOfBirth`. Column mapping is to be confirmed against AllStaff's template.
   - Use additions or delta files, **not full replace**: card members in the same group are not on AllStaff's file.
   - **Do not run "Provision"**: it creates Clerk invites and a dental product. Staff activate themselves.
2. **Staff activate** at `/AllStaff/activate`: employee ID + date of birth → create a login inline → confirm.
   - The ID matches as typed (spaces ignored), all upper-case or all lower-case.
   - Failures look identical whether the ID or the date was wrong.
   - 5 misses lock that ID for 15 minutes, and 300 misses an hour pause the whole group.
   - A login that already holds a membership (for example a card member) can't also claim a payroll activation.
3. **What activation grants.** An employer-settled bundle (`employer_listbill_<groupId>`, $0 to the member) and the AssureVantage Rx entitlement. It also stamps `eligibilityConfirmedAt` and the entry. The Rx dashboard shows "Paid through payroll deduction at AllStaff" instead of card billing.
4. **Return file.** Admin → Eligibility Confirmations → **New confirmations** builds a CSV of everyone confirmed since the last file and marks them sent. **Everyone confirmed** is a full list for reconciling. Files are stored for re-download. Card members never appear. The columns in `RETURN_COLUMNS` are provisional until AllStaff's template is in hand.

## Pending owner input

- AllStaff's eligibility template: import column mapping and return-file columns.
- AllStaff's broker, for commission.
- The payroll-deduction rate, before list billing.
- The card form the owner will describe.
