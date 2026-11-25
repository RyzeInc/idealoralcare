import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { NextRequest } from "next/server";
import { Webhook } from "svix";

const mocks = vi.hoisted(() => ({ action: vi.fn(), mutation: vi.fn() }));
vi.mock("convex/browser", () => ({
  ConvexHttpClient: class {
    action = mocks.action;
    mutation = mocks.mutation;
  },
}));
vi.mock("@/lib/convex-service", () => ({ convexServiceSecret: () => "service" }));
import { POST } from "./route";

const LEGACY = "whsec_" + Buffer.from("legacy-app-signing-key-0000000000").toString("base64");
const ASSURE = "whsec_" + Buffer.from("assure-app-signing-key-00000000000").toString("base64");
const OTHER = "whsec_" + Buffer.from("someone-elses-signing-key-0000000").toString("base64");

function signed(secret: string, type = "user.created") {
  const body = JSON.stringify({
    type,
    data: {
      id: "user_1",
      primary_email_address_id: "e1",
      email_addresses: [{ id: "e1", email_address: "member@example.com" }],
    },
  });
  const id = "msg_1";
  const timestamp = new Date();
  const signature = new Webhook(secret).sign(id, timestamp, body);
  return new NextRequest("https://www.assurevantage.com/api/clerk/webhook", {
    method: "POST",
    body,
    headers: {
      "svix-id": id,
      "svix-timestamp": String(Math.floor(timestamp.getTime() / 1000)),
      "svix-signature": signature,
    },
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv("NEXT_PUBLIC_CONVEX_URL", "https://test.convex.cloud");
  vi.stubEnv("CLERK_WEBHOOK_SECRET", LEGACY);
  mocks.action.mockResolvedValue(null);
  mocks.mutation.mockResolvedValue({ linked: false });
});
afterEach(() => vi.unstubAllEnvs());

test("accepts events signed by the original Clerk app", async () => {
  expect((await POST(signed(LEGACY))).status).toBe(200);
  expect(mocks.mutation).toHaveBeenCalledOnce();
});

test("accepts events signed by the AssureVantage Clerk app once its secret is configured", async () => {
  vi.stubEnv("CLERK_WEBHOOK_SECRET_ASSURE", ASSURE);
  expect((await POST(signed(ASSURE))).status).toBe(200);
  expect((await POST(signed(LEGACY))).status).toBe(200);
});

test("rejects the AssureVantage app's signature until its secret is configured", async () => {
  expect((await POST(signed(ASSURE))).status).toBe(401);
  expect(mocks.mutation).not.toHaveBeenCalled();
});

test("rejects a signature from neither app", async () => {
  vi.stubEnv("CLERK_WEBHOOK_SECRET_ASSURE", ASSURE);
  expect((await POST(signed(OTHER))).status).toBe(401);
  expect(mocks.mutation).not.toHaveBeenCalled();
});
