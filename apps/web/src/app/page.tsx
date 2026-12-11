'use client';

import { useEffect, useState } from 'react';
import { Loader2 } from 'lucide-react';
import type { UserDTO } from '@tracedocs/shared';
import { api } from '@/lib/api';
import { AuthGate } from '@/components/AuthGate';
import { Workspace } from '@/components/Workspace';

export default function HomePage() {
  const [user, setUser] = useState<UserDTO | null>(null);
  const [checking, setChecking] = useState(true);

  useEffect(() => {
    api
      .me()
      .then((res) => setUser(res.user))
      .catch(() => setUser(null))
      .finally(() => setChecking(false));
  }, []);

  if (checking) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#090b10] text-slate-400">
        <Loader2 className="h-5 w-5 animate-spin text-sky-400" />
      </div>
    );
  }

  if (!user) {
    return <AuthGate onAuthenticated={setUser} />;
  }

  return <Workspace user={user} onSignedOut={() => setUser(null)} />;
}
