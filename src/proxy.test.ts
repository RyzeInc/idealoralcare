import { beforeEach, expect, test, vi } from "vitest";
import { NextRequest, NextResponse, type NextFetchEvent } from "next/server";

const mocks = vi.hoisted(() => ({
  options: vi.fn(),
  auth: vi.fn(),
  lookup: vi.fn(),
  signIn: vi.fn(),
}));
vi.mock("@clerk/nextjs/server", async (original) => ({
  ...(await original<typeof import("@clerk/nextjs/server")>()),
  clerkMiddleware:
    (
      handler: (auth: typeof mocks.auth, request: NextRequest) => unknown,
      options: (request: NextRequest) => unknown,
    ) =>
    async (request: NextRequest) => {
      mocks.options(options(request));
      return handler(mocks.auth, request);
    },
}));
vi.mock("convex/browser", () => ({
  ConvexHttpClient: class {
    query = mocks.lookup;
    mutation = vi.fn();
  },
}));
import proxy from "./proxy";
import { MERGED_SERVICE_PAGES } from "./lib/assure-service-links";
const event = {} as NextFetchEvent;
beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv("NEXT_PUBLIC_CONVEX_URL", "https://test.convex.cloud");
  mocks.lookup.mockResolvedValue(null);
  mocks.signIn.mockReturnValue(
    NextResponse.redirect("https://www.assurevantage.com/assurevantage/sign-in"),
  );
  mocks.auth.mockResolvedValue({
    userId: null,
    redirectToSignIn: mocks.signIn,
  });
});

test("the Assure entry returns to its own homepage and preserves referral parameters", async () => {
  const response = await proxy(
    new NextRequest("https://www.assurevantage.com/assurevantage?ref=100001"),
    event,
  );
  expect(response?.headers.get("location")).toBe(
    "https://www.assurevantage.com/?ref=100001",
  );
  expect(mocks.options).not.toHaveBeenCalled();
});

test("a signed-out member scan signs in on assurevantage.com, the Clerk primary, with the original destination", async () => {
  await proxy(
    new NextRequest(
      "https://www.assurevantage.com/assurevantage/dashboard?tab=oral-scan",
    ),
    event,
  );
  expect(mocks.options).toHaveBeenCalledWith({
    signInUrl: "/assurevantage/sign-in",
    signUpUrl: "/assurevantage/sign-up",
  });
  expect(mocks.signIn).toHaveBeenCalledWith({
    returnBackUrl:
      "https://www.assurevantage.com/assurevantage/dashboard?tab=oral-scan",
  });
});

test("Ideal's existing member sign-in keeps its relative return path on the satellite", async () => {
  const response = await proxy(
    new NextRequest(
      "https://www.getidealoh.com/health/dashboard?tab=oral-scan",
    ),
    event,
  );
  expect(mocks.options).toHaveBeenCalledWith(
    expect.objectContaining({ isSatellite: true, domain: "getidealoh.com" }),
  );
  const target = new URL(response!.headers.get("location")!);
  expect(target.pathname).toBe("/health/sign-in");
  expect(target.searchParams.get("redirect_url")).toBe(
    "/health/dashboard?tab=oral-scan",
  );
});

test("split Clerk apps: each domain signs in with its own app and nothing is a satellite", async () => {
  vi.stubEnv("NEXT_PUBLIC_CLERK_TOPOLOGY", "split");
  vi.stubEnv("NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY_ASSURE", "pk_live_assure");
  vi.stubEnv("CLERK_SECRET_KEY_ASSURE", "sk_live_assure");
  try {
    const legacy = await proxy(
      new NextRequest("https://www.getidealoh.com/health/dashboard"),
      event,
    );
    expect(mocks.options).toHaveBeenLastCalledWith({
      signInUrl: "/health/sign-in",
      signUpUrl: "/health/sign-up",
    });
    const target = new URL(legacy!.headers.get("location")!);
    expect(target.origin).toBe("https://www.getidealoh.com");
    expect(target.pathname).toBe("/health/sign-in");

    await proxy(
      new NextRequest("https://www.assurevantage.com/assurevantage/dashboard"),
      event,
    );
    expect(mocks.options).toHaveBeenLastCalledWith({
      signInUrl: "/assurevantage/sign-in",
      signUpUrl: "/assurevantage/sign-up",
      publishableKey: "pk_live_assure",
      secretKey: "sk_live_assure",
    });
  } finally {
    vi.unstubAllEnvs();
  }
});

test("split Clerk apps: staff consoles requested on getidealoh.com move to assurevantage.com", async () => {
  vi.stubEnv("NEXT_PUBLIC_CLERK_TOPOLOGY", "split");
  try {
    const response = await proxy(
      new NextRequest("https://www.getidealoh.com/admin/hierarchy?tab=sites"),
      event,
    );
    expect(response!.headers.get("location")).toBe(
      "https://www.assurevantage.com/admin/hierarchy?tab=sites",
    );
    expect(mocks.options).not.toHaveBeenCalled();
  } finally {
    vi.unstubAllEnvs();
  }
});

test("public webhook endpoints do not start a satellite auth handshake", async () => {
  const response = await proxy(
    new NextRequest("https://www.assurevantage.com/api/stripe/webhook", {
      method: "POST",
    }),
    event,
  );
  expect(response!.status).toBe(200);
  expect(mocks.options).not.toHaveBeenCalled();
});

test.each([
  ["www.assurevantage.com", "/assurevantage/essentials"],
  ["www.getidealoh.com", "/newideal/essentials"],
])(
  "broker vanity links preserve attribution on %s",
  async (host, destination) => {
    mocks.lookup.mockResolvedValue({
      repCode: "100001",
      productHint: "essentials",
    });
    const response = await proxy(
      new NextRequest(`https://${host}/samplebroker`),
      event,
    );
    expect(response!.headers.get("location")).toBe(
      `https://${host}${destination}?ref=100001`,
    );
    expect(response!.headers.get("set-cookie")).toContain("ideal_ref=100001");
  },
);

test("new-brand marketing on an Ideal URL moves to Assure without changing Ideal's homepage", async () => {
  const response = await proxy(
    new NextRequest(
      "https://www.getidealoh.com/assurevantage/essentials?ref=100001",
    ),
    event,
  );
  expect(response!.headers.get("location")).toBe(
    "https://www.assurevantage.com/assurevantage/essentials?ref=100001",
  );
  expect(mocks.options).not.toHaveBeenCalled();
});

test("Ideal's homepage stays on Ideal while AssureVantage sign-in moves to assurevantage.com", async () => {
  for (const path of ["/", "/health", "/newideal/essentials"]) {
    const response = await proxy(
      new NextRequest(`https://www.getidealoh.com${path}`),
      event,
    );
    expect(response?.headers.get("location")).toBeFalsy();
  }
  for (const path of [
    "/assurevantage/sign-in?redirect_url=%2Fassurevantage%2Fdashboard",
    "/assurevantage/sign-up",
    "/assurevantage/sso-callback",
  ]) {
    const response = await proxy(
      new NextRequest(`https://www.getidealoh.com${path}`),
      event,
    );
    expect(response?.headers.get("location")).toBe(
      `https://www.assurevantage.com${path}`,
    );
  }
});

test("signed-out plan management returns through the protected Assure account flow", async () => {
  await proxy(
    new NextRequest("https://www.assurevantage.com/assurevantage/manage-plans"),
    event,
  );
  expect(mocks.signIn).toHaveBeenCalledWith({
    returnBackUrl: "https://www.assurevantage.com/assurevantage/manage-plans",
  });
});

test.each(Object.entries(MERGED_SERVICE_PAGES))(
  "%s redirects permanently to its membership section and preserves referral parameters",
  async (service, parent) => {
    const response = await proxy(new NextRequest(`https://www.assurevantage.com/assurevantage/${service}?ref=100001&utm_source=email`), event);
    expect(response!.status).toBe(308);
    expect(response!.headers.get("location")).toBe(`https://www.assurevantage.com/assurevantage/${parent}?ref=100001&utm_source=email#${service}`);
    expect(mocks.options).not.toHaveBeenCalled();
  },
);

test("AssureVantage checkout runs only on assurevantage.com and legacy service pages keep their destinations", async () => {
  for (const path of ["/assurevantage/program-checkout", "/assurevantage/program-success"]) {
    const assure = await proxy(new NextRequest(`https://www.assurevantage.com${path}`), event);
    expect(assure?.headers.get("location")).toBeFalsy();
    const legacy = await proxy(new NextRequest(`https://www.getidealoh.com${path}?session_id=cs_1`), event);
    expect(legacy?.headers.get("location")).toBe(`https://www.assurevantage.com${path}?session_id=cs_1`);
  }
  for (const path of ["/health/teledentistry", "/health/oral-health-scan", "/health/discount", "/newideal/essentials", "/newideal/balance-for-life", "/legacy-group/teledentistry"]) {
    const response = await proxy(new NextRequest(`https://www.getidealoh.com${path}`), event);
    expect(response?.headers.get("location")).toBeFalsy();
  }
  expect(mocks.auth).not.toHaveBeenCalled();
});

test("a signed-out Rx member signs in on the Rx wizard, not the AssureVantage portal page", async () => {
  const response = await proxy(
    new NextRequest("https://www.assurevantage.com/MMARX/dashboard?from=email"),
    event,
  );
  const target = new URL(response!.headers.get("location")!);
  expect(target.origin).toBe("https://www.assurevantage.com");
  expect(target.pathname).toBe("/MMARX/sign-in");
  expect(target.searchParams.get("redirect_url")).toBe("/MMARX/dashboard?from=email");
  expect(mocks.signIn).not.toHaveBeenCalled();
});

test("the Rx sign-in page itself stays public", async () => {
  const response = await proxy(
    new NextRequest("https://www.assurevantage.com/MMARX/sign-in"),
    event,
  );
  expect(response?.headers.get("location") ?? null).toBeNull();
  expect(mocks.auth).not.toHaveBeenCalled();
});

test("a signed-out AllStaff member signs in on the AllStaff wizard", async () => {
  const response = await proxy(
    new NextRequest("https://www.assurevantage.com/AllStaff/dashboard"),
    event,
  );
  const target = new URL(response!.headers.get("location")!);
  expect(target.pathname).toBe("/AllStaff/sign-in");
  expect(target.searchParams.get("redirect_url")).toBe("/AllStaff/dashboard");
  expect(mocks.signIn).not.toHaveBeenCalled();
});

test("/allstaff in any letter case lands on /AllStaff before rep-link routing", async () => {
  const response = await proxy(
    new NextRequest("https://www.assurevantage.com/allstaff?ref=1"),
    event,
  );
  expect(response?.status).toBe(308);
  expect(response?.headers.get("location")).toBe("https://www.assurevantage.com/AllStaff?ref=1");
  const legacy = await proxy(new NextRequest("https://www.getidealoh.com/AllStaff"), event);
  expect(legacy?.headers.get("location")).toBe("https://www.assurevantage.com/AllStaff");
});

test("a vanity link records the URL the visitor actually typed as their entry", async () => {
  mocks.lookup.mockResolvedValue({ repCode: "100001", productHint: null });
  const response = await proxy(
    new NextRequest("https://www.assurevantage.com/samplebroker?utm_source=flyer", {
      headers: { referer: "https://www.facebook.com/some/post?fbclid=abc" },
    }),
    event,
  );
  const cookie = response!.headers.get("set-cookie") ?? "";
  const entry = decodeURIComponent(cookie.match(/ideal_entry=([^;]+)/)![1]);
  expect(JSON.parse(entry)).toMatchObject({
    url: "/samplebroker?utm_source=flyer",
    code: "100001",
    referrer: "facebook.com/some/post",
    utm: { source: "flyer" },
  });
});
