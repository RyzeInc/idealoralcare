import { ConvexError } from 'convex/values';

/** The message to show for an error from a Convex function. */
export function errorText(err: unknown): string {
  // Production hides plain errors as "Server Error"; messages meant for people
  // are thrown as ConvexError and arrive in `data`.
  if (err instanceof ConvexError && typeof err.data === 'string') return err.data;
  const raw = err instanceof Error ? err.message : String(err);
  // Convex wraps server errors as "[CONVEX ...] Uncaught Error: message at handler ..."
  const match = raw.match(/(?:Uncaught (?:Convex)?Error: )([\s\S]*?)(?:\n\s+at |$)/);
  return (match?.[1] ?? raw).trim();
}
