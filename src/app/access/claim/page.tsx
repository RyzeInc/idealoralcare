'use client';

import { Suspense, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { SignOutButton, useUser } from '@clerk/nextjs';
import { useAction, useConvexAuth, useQuery } from 'convex/react';
import { CheckCircle2, ShieldCheck } from 'lucide-react';
import { api } from '@/convex/_generated/api';
import { useMoveOldLogin } from '@/components/auth/useMoveOldLogin';

/**
 * Accept an access invitation. The person signs in (or creates an account)
 * with the invited email, then accepts explicitly; the server checks the
 * account owns that verified email before turning any role on.
 *
 * A link that was already used or replaced by a newer one still leads
 * somewhere: someone who already has access is pointed at it, and someone
 * signed in with the invited email can accept their open invitation here.
 */
export default function ClaimAccessPage() {
  return (
    <Suspense fallback={<Shell><p className="text-slate-500">Loading…</p></Shell>}>
      <Claim />
    </Suspense>
  );
}

function Shell({ children }: { children: React.ReactNode }) {
  return (
    <main className="flex min-h-screen items-center justify-center bg-slate-50 p-6">
      <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-8 shadow-sm">{children}</div>
    </main>
  );
}

type ClaimResult = { home: string; warnings: string[] };

/** Run an accept call, then send the person where their new access starts. */
function useAccept() {
  const router = useRouter();
  const [state, setState] = useState<'idle' | 'claiming' | 'done'>('idle');
  const [error, setError] = useState<string | null>(null);
  const [warnings, setWarnings] = useState<string[]>([]);
  const accept = async (fn: () => Promise<ClaimResult>) => {
    setState('claiming');
    setError(null);
    try {
      const result = await fn();
      setWarnings(result.warnings);
      setState('done');
      setTimeout(() => router.push(result.home), result.warnings.length ? 4000 : 1500);
    } catch (err) {
      const raw = err instanceof Error ? err.message : String(err);
      setError(raw.match(/Uncaught Error: ([\s\S]*?)(?:\n|$)/)?.[1] ?? raw);
      setState('idle');
    }
  };
  return { state, error, warnings, accept };
}

function Accepted({ warnings }: { warnings: string[] }) {
  return (
    <div className="mt-6 space-y-2">
      <p className="flex items-center gap-2 text-sm font-medium text-emerald-700">
        <CheckCircle2 size={18} /> Accepted. Taking you there…
      </p>
      {warnings.map((w) => (
        <p key={w} className="rounded-lg bg-amber-50 p-2 text-sm text-amber-900">
          {w}
        </p>
      ))}
    </div>
  );
}

function SwitchAccount({ here }: { here: string }) {
  return (
    <p className="text-xs text-slate-500">
      Wrong account?{' '}
      <SignOutButton redirectUrl={here}>
        <button className="underline">Sign out</button>
      </SignOutButton>{' '}
      and sign in with the invited email, or{' '}
      <Link className="underline" href={`/health/sign-up?redirect_url=${encodeURIComponent(here)}`}>
        create a new account
      </Link>
      .
    </p>
  );
}

function SignInLinks({ here }: { here: string }) {
  return (
    <div className="mt-6 space-y-2">
      <Link
        href={`/health/sign-in?redirect_url=${encodeURIComponent(here)}`}
        className="block w-full rounded-lg bg-blue-600 px-4 py-2.5 text-center text-sm font-semibold text-white hover:bg-blue-700"
      >
        Sign in
      </Link>
      <Link
        href={`/health/sign-up?redirect_url=${encodeURIComponent(here)}`}
        className="block w-full rounded-lg border border-slate-300 px-4 py-2.5 text-center text-sm font-semibold text-slate-700 hover:bg-slate-50"
      >
        Create an account
      </Link>
    </div>
  );
}

function Claim() {
  const token = useSearchParams().get('token') ?? '';
  const { isSignedIn, user, isLoaded } = useUser();
  const { isAuthenticated } = useConvexAuth();
  const invitation = useQuery(api.access.invites.getInvitation, token ? { token } : 'skip');
  const claim = useAction(api.access.invites.claimInvitation);
  const { state, error, warnings, accept } = useAccept();

  const here = `/access/claim${token ? `?token=${encodeURIComponent(token)}` : ''}`;

  // Once accepted the link stops being valid; keep showing the result.
  if (state === 'done') {
    return (
      <Shell>
        <ShieldCheck className="mb-3 text-blue-600" size={28} />
        <h1 className="text-xl font-bold text-slate-900">You&apos;re in</h1>
        <Accepted warnings={warnings} />
      </Shell>
    );
  }
  if (!token || invitation?.state === 'invalid' || invitation?.state === 'expired') {
    return (
      <Shell>
        <LinkProblem expired={invitation?.state === 'expired'} here={here} />
      </Shell>
    );
  }
  if (invitation === undefined || !isLoaded) {
    return (
      <Shell>
        <p className="text-slate-500">Loading…</p>
      </Shell>
    );
  }

  return (
    <Shell>
      <ShieldCheck className="mb-3 text-blue-600" size={28} />
      <h1 className="text-xl font-bold text-slate-900">You&apos;re invited, {invitation.name.split(' ')[0]}</h1>
      <p className="mt-1 text-sm text-slate-600">This invitation is for {invitation.email} and includes:</p>
      <ul className="mt-3 space-y-1">
        {invitation.roles.map((role) => (
          <li key={role} className="rounded-lg bg-slate-50 px-3 py-2 text-sm text-slate-800">
            {role}
          </li>
        ))}
      </ul>

      {isSignedIn ? (
        <div className="mt-6 space-y-3">
          <p className="text-sm text-slate-600">
            Signed in as <span className="font-medium">{user?.primaryEmailAddress?.emailAddress}</span>.
          </p>
          <button
            onClick={() => accept(() => claim({ token }))}
            disabled={state === 'claiming' || !isAuthenticated}
            className="w-full rounded-lg bg-blue-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-blue-700 disabled:opacity-50"
          >
            {state === 'claiming' ? 'Accepting…' : 'Accept invitation'}
          </button>
          {error && <p className="rounded-lg bg-red-50 p-2 text-sm text-red-700">{error}</p>}
          <SwitchAccount here={here} />
        </div>
      ) : (
        <>
          <p className="mt-6 text-sm text-slate-600">Sign in or create an account using the invited email address, then come back here to accept.</p>
          <SignInLinks here={here} />
        </>
      )}
    </Shell>
  );
}

const PORTALS = [
  { key: 'admin', label: 'Admin console', href: '/admin' },
  { key: 'partner', label: 'Partner portal', href: '/partner' },
  { key: 'employer', label: 'Eligibility uploads', href: '/employer/upload' },
] as const;

/**
 * The link no longer works (used, replaced or expired). Point people who
 * already have access at it, and let anyone signed in with an invited email
 * accept their open invitation without the link.
 */
function LinkProblem({ expired, here }: { expired: boolean; here: string }) {
  const { isSignedIn, isLoaded, user } = useUser();
  const { isAuthenticated } = useConvexAuth();
  const mine = useQuery(api.access.me.getMyAccess, isAuthenticated ? {} : 'skip');
  const claimMine = useAction(api.access.invites.claimMyInvitation);
  const { state, error, warnings, accept } = useAccept();
  const open = PORTALS.filter((portal) => mine?.portals[portal.key]);
  // Access from before the Clerk split may sit on their old login: move it first.
  const movingOldLogin = useMoveOldLogin(!!isSignedIn && isAuthenticated && mine !== undefined && !open.length);

  if (!isLoaded || (isSignedIn && (!isAuthenticated || mine === undefined)) || movingOldLogin) {
    return <p className="text-slate-500">Loading…</p>;
  }
  if (state === 'done') {
    return (
      <>
        <ShieldCheck className="mb-3 text-blue-600" size={28} />
        <h1 className="text-xl font-bold text-slate-900">You&apos;re in</h1>
        <Accepted warnings={warnings} />
      </>
    );
  }

  if (isSignedIn && open.length) {
    return (
      <>
        <ShieldCheck className="mb-3 text-blue-600" size={28} />
        <h1 className="text-xl font-bold text-slate-900">Your access is already set up</h1>
        <p className="mt-2 text-sm text-slate-600">
          Signed in as <span className="font-medium">{user?.primaryEmailAddress?.emailAddress}</span>. This link has already been used, but you don&apos;t need it.
        </p>
        <div className="mt-6 space-y-2">
          {open.map((portal) => (
            <Link
              key={portal.key}
              href={portal.href}
              className="block w-full rounded-lg bg-blue-600 px-4 py-2.5 text-center text-sm font-semibold text-white hover:bg-blue-700"
            >
              Open {portal.label}
            </Link>
          ))}
        </div>
      </>
    );
  }

  return (
    <>
      <h1 className="text-xl font-bold text-slate-900">{expired ? 'This invitation link expired' : 'This link isn’t valid'}</h1>
      <p className="mt-2 text-sm text-slate-600">
        {expired
          ? 'Ask the person who invited you to send a new link.'
          : 'It may have been used already or replaced by a newer invitation.'}
      </p>
      {isSignedIn ? (
        <div className="mt-6 space-y-3">
          <p className="text-sm text-slate-600">
            Signed in as <span className="font-medium">{user?.primaryEmailAddress?.emailAddress}</span>. If you were invited with this email and the
            invitation is still open, you can accept it here.
          </p>
          <button
            onClick={() => accept(() => claimMine({}))}
            disabled={state === 'claiming' || !isAuthenticated}
            className="w-full rounded-lg bg-blue-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-blue-700 disabled:opacity-50"
          >
            {state === 'claiming' ? 'Checking…' : 'Accept my invitation'}
          </button>
          {error && <p className="rounded-lg bg-red-50 p-2 text-sm text-red-700">{error}</p>}
          <SwitchAccount here={here} />
        </div>
      ) : (
        <>
          <p className="mt-4 text-sm text-slate-600">
            Were you invited? Sign in, or create an account, with the email the invitation was sent to. You&apos;ll come back here and can accept it
            without the link.
          </p>
          <SignInLinks here={here} />
        </>
      )}
    </>
  );
}
