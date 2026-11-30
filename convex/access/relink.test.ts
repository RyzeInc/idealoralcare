/**
 * MOVING ACCESS TO AN ASSUREVANTAGE LOGIN — since the Clerk split, staff
 * whose access still points at their old getidealoh.com login get it moved to
 * the AssureVantage login that verified the same email. These cover the
 * rules that stop the move from ever taking over someone's working access.
 */

/* eslint-disable @typescript-eslint/no-explicit-any */
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { convexTest } from "convex-test";
import { ConvexError } from "convex/values";
import schema from "../schema";
import { api } from "../_generated/api";
import { resolveAccess } from "../lib/access/resolve";
import { ensureBuiltInPacks, importLegacyForProfile, upsertProfile } from "../lib/access/provision";

const ASSURE = "https://clerk.assurevantage.com";
const as = (id: string, issuer = ASSURE) => ({ tokenIdentifier: `${issuer}|${id}` });

type ClerkDirectory = Record<string, Array<{ email: string; verified: boolean }>>;

/** Fake the AssureVantage Clerk app: users by id, and the email search. */
function clerkApp(users: ClerkDirectory) {
  const shape = (id: string) => ({
    id,
    email_addresses: users[id].map((e) => ({ email_address: e.email, verification: { status: e.verified ? "verified" : "unverified" } })),
  });
  return vi.spyOn(globalThis, "fetch").mockImplementation(async (input: any) => {
    const url = String(input instanceof Request ? input.url : input);
    const byEmail = url.match(/[?&]email_address=([^&]+)/);
    if (byEmail) {
      const email = decodeURIComponent(byEmail[1]);
      return new Response(JSON.stringify(Object.keys(users).filter((id) => users[id].some((e) => e.email === email)).map(shape)));
    }
    const byId = url.match(/\/v1\/users\/([^/?]+)$/);
    if (byId) {
      const id = decodeURIComponent(byId[1]);
      return users[id] ? new Response(JSON.stringify(shape(id))) : new Response(JSON.stringify({ errors: [] }), { status: 404 });
    }
    throw new Error(`Unexpected fetch ${url}`);
  });
}

/** An owner (the admin) and Kyle, an owner whose access sits on his old login. */
async function setup() {
  const t = convexTest(schema);
  const kyleProfile = await t.run(async (ctx) => {
    const now = Date.now();
    await ensureBuiltInPacks(ctx);
    await ctx.db.insert("adminUsers", { clerkUserId: "dylan", email: "dylan@ryze.test", name: "Dylan", role: "owner", createdAt: now });
    await ctx.db.insert("adminUsers", { clerkUserId: "kyle_old", email: "kyle@ryze.test", name: "Kyle", role: "owner", createdAt: now });
    const id = await upsertProfile(ctx, { email: "kyle@ryze.test", name: "Kyle", clerkUserId: "kyle_old", status: "active" });
    await importLegacyForProfile(ctx, id);
    return id;
  });
  return { t, kyleProfile, dylan: t.withIdentity(as("dylan")) };
}

beforeEach(() => {
  vi.stubEnv("CLERK_SECRET_KEY_ASSURE", "sk_assure");
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

describe("signing in to assurevantage.com", () => {
  test("moves access off the old login to the login that verified the same email", async () => {
    const s = await setup();
    clerkApp({ kyle_new: [{ email: "kyle@ryze.test", verified: true }], dylan: [] });
    expect(await s.t.withIdentity(as("kyle_new")).action(api.access.relink.claimMyAccess, {})).toEqual({ moved: true });

    const now = await s.t.run((ctx) => resolveAccess(ctx, "kyle_new"));
    expect(now).toMatchObject({ source: "profile", isStaff: true, isOwner: true });
    expect((await s.t.run((ctx) => resolveAccess(ctx, "kyle_old"))).source).toBe("none");
    const audit = await s.t.run((ctx) => ctx.db.query("adminAuditLog").collect());
    expect(audit.map((a) => a.action)).toContain("access.login.move");
  });

  test("never takes over a login that still signs in to assurevantage.com", async () => {
    const s = await setup();
    clerkApp({ kyle_new: [{ email: "kyle@ryze.test", verified: true }], kyle_old: [{ email: "kyle@ryze.test", verified: true }] });
    expect(await s.t.withIdentity(as("kyle_new")).action(api.access.relink.claimMyAccess, {})).toEqual({ moved: false });
    expect((await s.t.run((ctx) => resolveAccess(ctx, "kyle_old"))).isOwner).toBe(true);
  });

  test("an unverified email, or a token from the original app, moves nothing", async () => {
    const s = await setup();
    const fetchMock = clerkApp({ kyle_new: [{ email: "kyle@ryze.test", verified: false }] });
    expect(await s.t.withIdentity(as("kyle_new")).action(api.access.relink.claimMyAccess, {})).toEqual({ moved: false });

    fetchMock.mockClear();
    expect(await s.t.withIdentity(as("kyle_new", "https://clerk.getidealoh.com")).action(api.access.relink.claimMyAccess, {})).toEqual({ moved: false });
    expect(fetchMock).not.toHaveBeenCalled();
    expect((await s.t.run((ctx) => resolveAccess(ctx, "kyle_old"))).isOwner).toBe(true);
  });

  test("never merges into a login that already has access records", async () => {
    const s = await setup();
    await s.t.run((ctx) => upsertProfile(ctx, { email: "other@ryze.test", name: "Other", clerkUserId: "kyle_new", status: "active" }));
    clerkApp({ kyle_new: [{ email: "kyle@ryze.test", verified: true }] });
    expect(await s.t.withIdentity(as("kyle_new")).action(api.access.relink.claimMyAccess, {})).toEqual({ moved: false });
    expect((await s.t.run((ctx) => resolveAccess(ctx, "kyle_old"))).isOwner).toBe(true);
  });
});

describe("an admin moving someone's login", () => {
  test("moves an owner to their verified AssureVantage login, and explains when it can't", async () => {
    const s = await setup();
    const fetchMock = clerkApp({ dylan: [] });
    await expect(s.dylan.action(api.access.relink.moveToAssureLogin, { profileId: s.kyleProfile })).rejects.toThrow(/No AssureVantage login has verified/);
    await expect(
      s.t.withIdentity(as("stranger")).action(api.access.relink.moveToAssureLogin, { profileId: s.kyleProfile }),
    ).rejects.toThrow(/Unauthorized/);

    fetchMock.mockRestore();
    clerkApp({ dylan: [], kyle_new: [{ email: "kyle@ryze.test", verified: true }] });
    expect(await s.dylan.action(api.access.relink.moveToAssureLogin, { profileId: s.kyleProfile })).toEqual({ moved: true });
    expect((await s.t.run((ctx) => resolveAccess(ctx, "kyle_new"))).isOwner).toBe(true);
    // Production hides plain errors as "Server Error"; explanations must be ConvexErrors.
    const already = await s.dylan.action(api.access.relink.moveToAssureLogin, { profileId: s.kyleProfile }).catch((err) => err);
    expect(already).toBeInstanceOf(ConvexError);
    expect(already.data).toMatch(/already on their AssureVantage login/);
  });
});

describe("importing an invited person", () => {
  test("spends their invitation link instead of leaving it to fail as 'not valid'", async () => {
    const s = await setup();
    clerkApp({ dylan: [] }); // nobody has an AssureVantage login with this email yet
    const invited = await s.dylan.action(api.access.invites.invitePerson, {
      email: "julian@ryze.test", name: "Julian", sendEmail: false,
      roles: [{ role: "staff", packIds: [await s.t.run(async (ctx) => (await ctx.db.query("accessPacks").withIndex("by_key", (q) => q.eq("key", "owner")).first())!._id)] }],
    });
    await s.t.run((ctx) => ctx.db.insert("adminUsers", { clerkUserId: "julian", email: "julian@ryze.test", name: "Julian", role: "editor", createdAt: Date.now() }));
    await s.dylan.mutation(api.access.sync.importBatch, { source: "staff", cursor: null });
    const profile = await s.t.run((ctx) => ctx.db.get(invited.profileId));
    expect(profile).toMatchObject({ status: "active", clerkUserId: "julian" });
    expect(profile!.inviteTokenHash).toBeUndefined();
  });
});
