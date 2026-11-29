# Handoff: Clerk split cutover (one Clerk app per domain)

Written November 28, 2026 for a Claude Code on the web session that runs the cutover with the owner. The owner has Clerk, Cloudflare, GoDaddy, Resend, Vercel and Convex open in their browser.

## Read this first (for the agent)

- **The owner wants you to do the dashboard work yourself.** Use whatever browser or computer-control tools this session has: Claude in Chrome (`mcp__claude-in-chrome__*`), or desktop control of the owner's Mac (`mcp__remote-devices__*`). If you have neither, say so plainly and tell the owner which one to connect. Do not claim to have done a dashboard step you could not do.
- **You have standing approval for every step in this document,** including the planned sign-in outage in Phases 1–3. Stop and ask only when:
  - a dashboard shows something this document does not expect;
  - a check fails;
  - you need a login, 2FA code or other human-only step.
- **Verify each step before moving on:** DNS with `dig`, Clerk with `curl`, and dashboards by reading the page.
- **Keep secrets out of the chat.** Copy secret keys (`sk_live_…`, `whsec_…`, the encryption key, a Convex deploy key) from one dashboard straight into another, or into a shell variable for one command. Never print them or commit them. Publishable keys (`pk_live_…`) are public.
- **For Convex CLI steps,** create a production deploy key in the Convex dashboard (Settings → Deploy keys) and use it only as an environment variable for the command. Delete that deploy key when Phase 4 is done.
- **Do the Phase 7 code changes.**
- **Do not run `clerk init`, `clerk link` or `clerk env pull` without `--print` in the repo.** They overwrite `.env.local` with the wrong app's keys.
- **Never create a new Clerk application.** The new AssureVantage app already exists: `app_3MabSDLUT0a44JLCCoj9c1OZBng`.
- **Do not touch email DNS** other than the Clerk records listed below. The "Never touch" table is the list.
- **Rules in `AGENTS.md` still apply.** In particular, never edit `src/components/marketing/legacy-ideal` or refresh its freeze baseline.
- **Owner preference:** commit directly to `main`, with no branches or PRs unless asked. Pull before committing, because other sessions push to `main` too.

## What we are doing and why

Today, one Clerk instance serves both domains:

- assurevantage.com is the primary.
- getidealoh.com is a satellite.
- Every getidealoh.com member sign-in bounces through assurevantage.com and back, about seven redirects.

The owner decided (November 25) that no member uses both brands, so each domain gets its own Clerk app:

| Domain | Clerk app | Who signs in there |
|---|---|---|
| getidealoh.com | **Original app**: the existing instance, `ins_3AK2PTyzQotCMRHQAHbGzIBPUuN`. Its primary moves back to getidealoh.com. | All existing members and legacy group employers. They keep their Clerk user IDs, so nothing is migrated. |
| assurevantage.com | **New app**: `app_3MabSDLUT0a44JLCCoj9c1OZBng` | Admins, brokers, partners (`/admin`, `/partner`, `/access`) and future AssureVantage members. No real AssureVantage members exist yet. |

The code for this is already on `main` (commit `6af6c63`) and is **dormant**: it does nothing until `NEXT_PUBLIC_CLERK_TOPOLOGY=split` is set in Vercel and the site is rebuilt. Background and design are in the "Separate Clerk apps per domain" section of `docs/internal/primary-brand-rollout.md`.

## Current state (checked November 28, 2026)

- Both `clerk.getidealoh.com` and `clerk.assurevantage.com` serve the **same** instance: the JWKS `kid` is `ins_3AK2PTyzQotCMRHQAHbGzIBPUuN` on both. Its `home_url` is `https://assurevantage.com`. The November 18 layout is live and working.
- The deployed code runs in satellite mode, and Vercel's `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY` encodes `clerk.assurevantage.com`.
- The Convex production deployment may not yet have the new Convex files from `6af6c63` (`convex/admin/staffRelink.ts`, `convex/lib/clerkInstance.ts`). Phase 0 deploys them.

### Clerk DNS records today

| Record | getidealoh.com (Cloudflare) | assurevantage.com (GoDaddy) |
|---|---|---|
| `clerk` CNAME | `frontend-api.clerk.services` | `frontend-api.clerk.services` |
| `accounts` CNAME | `accounts.clerk.services` | `accounts.clerk.services` |
| `clkmail` CNAME | `mail.om6bw66it2gn.clerk.services` | `mail.3uadn7xgmi6o.clerk.services` |
| `clk._domainkey` CNAME | `dkim1.om6bw66it2gn.clerk.services` | `dkim1.3uadn7xgmi6o.clerk.services` |
| `clk2._domainkey` CNAME | `dkim2.om6bw66it2gn.clerk.services` | `dkim2.3uadn7xgmi6o.clerk.services` |

### Never touch (email that is not Clerk)

| Domain | Records | Used by |
|---|---|---|
| getidealoh.com | MX `aspmx.l.google.com` and its alternates; TXT `v=spf1 include:_spf.google.com ~all`; TXT `resend._domainkey` | Google Workspace mail. Resend sends app email from `noreply@` and `support@getidealoh.com`. |
| getidealoh.com | anything under `outreach.getidealoh.com` | CRM outreach sending domain |
| assurevantage.com | MX `mx1`/`mx2`/`mx3-usg2.ppe-hosted.com`; TXT `v=spf1 include:_spf-usg2.ppe-hosted.com include:secureserver.net ~all`; TXT `_dmarc` (`p=quarantine`) | Proofpoint / GoDaddy mail |

The Clerk `clkmail` and DKIM records live on their own subdomains, so the root SPF does not need a Clerk entry.

assurevantage.com has DMARC `p=quarantine`. Until the new app's `clk._domainkey` and `clk2._domainkey` records verify, its verification and reset emails may land in spam. Wait for Clerk's email status to show **Verified** before testing sign-up.

## Phase 0: preparation (no visitor impact; do it any time before the window)

1. **Deploy Convex from a clean copy of `main`.** Use the web session's clone or a fresh clone. Do **not** use the owner's local working copy: it has uncommitted Rx files (`convex/lib/rxBrand`, `rxCatalog`) that must not ship by accident.
   - Command: `npx convex deploy`. It needs `CONVEX_DEPLOY_KEY` for production. The owner either adds it as an environment secret in the web session settings, or runs the command themselves from a clean clone.
   - This is safe before the cutover: with `CLERK_SECRET_KEY_ASSURE` unset, Convex keeps using `CLERK_SECRET_KEY` for everything.
2. **Write down the original app's settings** so the new app can match them. In the Clerk dashboard, original app, production, note:
   - **User & authentication:** email/password on or off; Google on or off; username and phone settings; required fields at sign-up; password rules; email verification method (code or link).
   - **Sessions:** lifetime and inactivity timeout.
   - **JWT templates → `convex`:** copy the claims JSON exactly. Note the lifetime too.
   - **Webhooks:** the endpoint URL and the subscribed events.
   - **Google SSO:** the Client ID in use. The secret stays in Google Cloud.
   - **Emails:** any customised templates.
3. **Configure the new app (`app_3MabSDLUT0a44JLCCoj9c1OZBng`) to match**, on its development instance for now:
   - The same sign-in methods, password rules and session lifetime.
   - A JWT template named exactly **`convex`**, with the same claims. Clerk adds audience `convex` automatically for the Convex template; check it.
   - AssureVantage branding: application name, logo, email sender name.
4. **List every staff account.** These are admins, brokers and partners who will re-register in the new app. Get the list from the Convex dashboard, production tables `adminUsers`, `accessProfiles`, `distributionPartners` and `partnerLeaders`: the email of each row that has a `clerkUserId`.
5. **Lower DNS TTLs** on the five Clerk records on both domains to 5 minutes or the lowest available, at least an hour before the window. In Cloudflare, all Clerk records must be **DNS only** (grey cloud), never proxied.
6. **Generate the encryption key.** The owner runs `openssl rand -hex 32` locally.
7. **Stage only inert Vercel variables** (Production environment, no redeploy). Any push to `main` triggers a deploy, so stage only values that change nothing on their own:
   - `CLERK_ENCRYPTION_KEY` = the value from step 6.
   - `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY_ASSURE` = `pk_live_Y2xlcmsuYXNzdXJldmFudGFnZS5jb20k`. This is `clerk.assurevantage.com$` in base64; a publishable key is just the Frontend API host encoded. Confirm it matches what the new app shows once its production instance exists.
   - Do **not** set `NEXT_PUBLIC_CLERK_TOPOLOGY` yet.
   - Do **not** change `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY` yet.
8. **Check Vercel for leftover Clerk satellite variables.** Look for `NEXT_PUBLIC_CLERK_IS_SATELLITE`, `NEXT_PUBLIC_CLERK_DOMAIN`, `NEXT_PUBLIC_CLERK_PROXY_URL`, `CLERK_DOMAIN` and `CLERK_IS_SATELLITE`.
   - `@clerk/nextjs` reads these automatically and applies them to every host. In split mode they would make getidealoh.com a satellite again.
   - Note them now and delete them in Phase 3.
9. **Google Cloud Console → the OAuth client the original app uses → Authorized redirect URIs.** Make sure both of these are listed (adding one is harmless):
   - `https://clerk.getidealoh.com/v1/oauth_callback`
   - `https://clerk.assurevantage.com/v1/oauth_callback`

   The new app can use the same Google client ID and secret.

## The cutover window

Pick a low-traffic time early in the day, not late at night: the rollback is not instant. Tell any other coding sessions to **stop pushing to `main`** during the window.

**Expect sign-in to be down on both domains for 10–30 minutes.** It starts at Phase 1 step 1 and ends when the Phase 3 redeploy is live. Public pages, cart and checkout browsing stay up; account creation and sign-in do not.

### Phase 1: move the original app back to getidealoh.com

1. **Clerk, original app, production, Domains:**
   - Remove the satellite domain `getidealoh.com`.
   - Change the **primary domain** to `getidealoh.com`. This releases assurevantage.com from this instance.
2. Clerk shows the DNS records for getidealoh.com. **Compare them with the table above.**
   - `clerk` and `accounts` will almost certainly match already.
   - If the `clkmail` and DKIM targets differ, edit those three in **Cloudflare** (DNS only) to exactly what Clerk shows.
3. In the original app's Domains page, wait until DNS, SSL and Email all show verified.
4. **Agent verifies:**
   ```
   dig +short CNAME clkmail.getidealoh.com
   curl -s https://clerk.getidealoh.com/v1/environment | grep -o '"home_url":"[^"]*"'
   ```
   `home_url` should now be the getidealoh.com address.
5. **Original app → API keys:** the publishable key should now be `pk_live_Y2xlcmsuZ2V0aWRlYWxvaC5jb20k` (`clerk.getidealoh.com$`).
   - The secret key normally does not change. If it did, note it for Phase 3.

### Phase 2: give assurevantage.com to the new app

1. **Clerk, new app `app_3MabSDLUT0a44JLCCoj9c1OZBng`:** create the production instance with domain `assurevantage.com`. The dashboard calls this "Deploy to production"; the CLI equivalent is `npx -y clerk@latest deploy --domain assurevantage.com`.
   - If Clerk says the domain is in use, Phase 1 has not fully released it. Wait a few minutes and retry; if it persists, contact Clerk support.
   - When asked, clone settings from the development instance.
2. Clerk shows the DNS records for assurevantage.com. In **GoDaddy**:
   - `clerk` and `accounts` likely already point at the right targets. Leave them if they match.
   - **Edit** `clkmail`, `clk._domainkey` and `clk2._domainkey` to the new targets. Edit them; do not add duplicates.
   - Touch nothing else.
3. Wait in the new app's Domains page until DNS, SSL and Email all show verified.
4. **Agent verifies:**
   ```
   dig +short CNAME clkmail.assurevantage.com          # new target, not mail.3uadn7xgmi6o...
   curl -s https://clerk.assurevantage.com/.well-known/jwks.json | grep -o '"kid":"[^"]*"'
   ```
   The `kid` must **no longer** be `ins_3AK2PTyzQotCMRHQAHbGzIBPUuN`; that shows the new instance is serving.
5. **New app, production:**
   - **JWT templates:** confirm the `convex` template exists. Recreate it from the Phase 0 notes if it did not clone.
   - **SSO:** enable Google with the same custom credentials, if the original app uses Google.
   - **Webhooks:** add the endpoint `https://www.assurevantage.com/api/clerk/webhook` with the same events as the original app. Copy its **signing secret** for Phase 3.
   - **API keys:** copy the **secret key** for Phase 3, and confirm the publishable key equals the staged `pk_live_Y2xlcmsuYXNzdXJldmFudGFnZS5jb20k`.

### Phase 3: switch the site over (Vercel and Convex)

1. **Vercel → Project → Settings → Environment Variables, Production only:**

   | Variable | Value |
   |---|---|
   | `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY` | `pk_live_Y2xlcmsuZ2V0aWRlYWxvaC5jb20k` (the original app's new key) |
   | `CLERK_SECRET_KEY` | the original app's secret; update only if Phase 1 step 5 showed it changed |
   | `CLERK_WEBHOOK_SECRET` | unchanged (the original app's webhook) |
   | `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY_ASSURE` | already staged |
   | `CLERK_SECRET_KEY_ASSURE` | the new app's secret key |
   | `CLERK_WEBHOOK_SECRET_ASSURE` | the new app's webhook signing secret |
   | `CLERK_ENCRYPTION_KEY` | already staged |
   | `NEXT_PUBLIC_CLERK_TOPOLOGY` | `split` |

   Delete any satellite variables found in Phase 0 step 8.

2. **Convex → production → Settings → Environment Variables:**
   - `CLERK_SECRET_KEY` = the original app's secret. Check it is set and current.
   - `CLERK_SECRET_KEY_ASSURE` = the new app's secret.
   - `CLERK_JWT_ISSUER_DOMAIN` may stay as it is, provided it is `https://clerk.getidealoh.com` or `https://clerk.assurevantage.com`; either value trusts both issuers (`convex/auth.config.ts`).
   - These take effect immediately, with no redeploy.
3. **Redeploy production in Vercel.** Use Deployments → latest production → Redeploy, and untick "use existing build cache". `NEXT_PUBLIC_*` values are baked in at build time.
4. When the deploy is live, sign-in is back. Continue with Phase 4 straight away.

### Phase 4: re-create staff accounts

Staff rows in Convex still hold their **old** Clerk user IDs. For each email on the Phase 0 list:

1. The person signs up at `https://www.assurevantage.com/assurevantage/sign-up` with the **same email**, and verifies it.
   - An admin can instead send an invite from the admin console. Since `6af6c63`, staff invites go through the new app.
2. Link their Convex rows to the new Clerk ID. This needs the Convex deploy key; run it from a clean checkout:
   ```
   npx convex run --prod admin/staffRelink:relinkStaffByEmail '{"email":"person@example.com"}'
   ```
   - It looks the user up in the new app, requires exactly one **verified** match, and rewrites `clerkUserId` on `adminUsers`, `accessProfiles`, `distributionPartners` and `partnerLeaders`.
   - It refuses if the new ID already owns rows.
3. The person signs out and back in, then checks that their console loads.

Do the owner's own admin account first.

### Phase 5: verify (agent drives, owner clicks)

Do every check in a private window.

**getidealoh.com** (member flows)
- [ ] Sign in as an existing member at `https://www.getidealoh.com/health/sign-in`. There is no visit to assurevantage.com; the URL bar stays on getidealoh.com throughout. The member lands on the dashboard with their existing data.
- [ ] Sign-up and the verification email arrive. Check the inbox, not spam.
- [ ] Forgot password and the reset email work.
- [ ] Google sign-in works, if enabled.
- [ ] Legacy employer sign-in at `/employer/sign-in` works.
- [ ] `/admin` on getidealoh.com redirects to `https://www.assurevantage.com/admin`.
- [ ] `/health` and `/newideal` marketing look unchanged, and their enrollment buttons go to their original destinations.

**assurevantage.com**
- [ ] Admin sign-in; `/admin` loads, and Convex data loads (this proves the `convex` JWT template is accepted).
- [ ] Broker or partner sign-in; their console loads.
- [ ] Public checkout at `/assurevantage/program-checkout`: the inline account step creates an account without leaving assurevantage.com. Use Stripe test mode, or the owner's test card policy.
- [ ] No step anywhere shows a getidealoh.com URL.
- [ ] `/MMARX` still loads.

**Back end**
- [ ] Clerk, both apps → Webhooks → recent deliveries for the test sign-ups show `200`.
- [ ] The Vercel runtime logs show no `NEXT_PUBLIC_CLERK_TOPOLOGY=split requires…` errors and no Clerk handshake loops.

### Rollback (if Phase 5 fails badly)

1. Vercel: unset `NEXT_PUBLIC_CLERK_TOPOLOGY`, set `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY` back to `pk_live_Y2xlcmsuYXNzdXJldmFudGFnZS5jb20k`, and redeploy without cache.
2. Clerk:
   - New app: remove the assurevantage.com production domain.
   - Original app: set the primary back to assurevantage.com and re-add the satellite getidealoh.com.
3. DNS: point the assurevantage.com `clkmail` and DKIM records back to the `3uadn7xgmi6o` targets in the table above.
4. Convex: unset `CLERK_SECRET_KEY_ASSURE`.
5. Staff rows relinked in Phase 4 now point at new-app IDs. Relink them back the same way if needed, or ask the agent for a reverse run.

## Phase 7: code cleanup after the owner confirms the cutover works (agent)

Only after the owner says the split is live and verified:

1. **Remove the satellite code paths:**
   - `src/components/auth/SatelliteAuthRedirect.tsx`, its test, and its uses in `src/app/health/sign-in`, `sign-up` and `forgot-password`;
   - the cross-origin branches in `src/lib/auth-return.ts`;
   - the legacy-host redirect in `src/app/(auth)/employer/sign-in|sign-up`;
   - `isSatellite` and `allowedRedirectOrigins` handling in `src/lib/site-domains.ts` and `src/components/providers/DomainClerkProvider.tsx`.

   Decide with the owner whether `NEXT_PUBLIC_CLERK_TOPOLOGY` becomes the default or is removed.
2. **Update `AGENTS.md`:**
   - Replace the November 18 Clerk paragraph and the "prepared but not live" paragraph with the split rule. Each domain is the primary of its own Clerk app; there is no cross-domain sign-in; staff consoles live on assurevantage.com.
   - Keep the rule that an AssureVantage visitor never sees a getidealoh.com URL.
3. **Update `docs/internal/primary-brand-rollout.md`:** mark the split section as live, with the date.
4. **Optional, ask the owner first:** `src/app/api/clerk/users/route.ts` and `users/[id]/route.ts` only check for a signed-in user, despite comments saying admin-only. Add the existing guard in `src/lib/require-admin-request.ts`.
5. **Run checks:** `npx tsc --noEmit`, `npx vitest run`, and the lint script. The full suite had 23 failures in 4 files before this work. Compare against those; do not treat them as new.
6. **Commit to `main`** (pull first), then push.

The owner's local Claude Code keeps a memory note (`assurevantage-never-getidealoh.md`) that must also be updated; tell the owner to ask their local session to do it.
