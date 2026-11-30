/**
 * Clerk users that own an email address, counting only addresses Clerk has
 * VERIFIED. Linking access to an account by email relies on this: signing up
 * with someone else's address must never take over their access.
 */
import { ConvexError } from "convex/values";
export async function verifiedClerkUserIdsForEmail(
  secret: string,
  email: string,
): Promise<string[]> {
  const address = email.trim().toLowerCase();
  const response = await fetch(
    `https://api.clerk.com/v1/users?email_address=${encodeURIComponent(address)}`,
    { headers: { Authorization: `Bearer ${secret}` } },
  );
  if (!response.ok) throw new ConvexError(`Clerk lookup failed (${response.status})`);
  const body: unknown = await response.json();
  const users: Array<{
    id: string;
    email_addresses?: Array<{ email_address: string; verification?: { status?: string } }>;
  }> = Array.isArray(body) ? body : ((body as { data?: never[] }).data ?? []);
  return users
    .filter((user) =>
      (user.email_addresses ?? []).some(
        (e) =>
          e.email_address.trim().toLowerCase() === address &&
          e.verification?.status === "verified",
      ),
    )
    .map((user) => user.id);
}
