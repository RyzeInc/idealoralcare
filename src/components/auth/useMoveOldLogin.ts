'use client';

import { useEffect, useRef, useState } from 'react';
import { useAction } from 'convex/react';
import { api } from '@/convex/_generated/api';

/**
 * For a signed-in person with no access: move access that still points at
 * their login from before the Clerk split onto this one, once per page view
 * (see convex/access/relink.ts). Access queries update by themselves when it
 * moves. Returns true while the check runs.
 */
export function useMoveOldLogin(hasNoAccess: boolean): boolean {
  const claimMyAccess = useAction(api.access.relink.claimMyAccess);
  const started = useRef(false);
  const [finished, setFinished] = useState(false);
  useEffect(() => {
    if (!hasNoAccess || started.current) return;
    started.current = true;
    claimMyAccess({})
      .catch(() => null)
      .finally(() => setFinished(true));
  }, [hasNoAccess, claimMyAccess]);
  return hasNoAccess && !finished;
}
