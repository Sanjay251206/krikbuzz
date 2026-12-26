"use client";

import { useEffect } from "react";
import { Show, SignInButton, SignUpButton, UserButton, useAuth, useUser } from "@clerk/nextjs";
import type { PublicUser } from "@krikbuzz/schema";

interface ClerkAuthBridgeProps {
  onTokenChange: (token: string | null, user: PublicUser | null) => void;
}

/**
 * Renders real Clerk Core 3 auth controls (<Show>, <SignInButton>, <SignUpButton>, <UserButton>)
 * and syncs the active Clerk session token + user profile into the match centre state.
 */
export function ClerkAuthBridge({ onTokenChange }: ClerkAuthBridgeProps) {
  const { isSignedIn, getToken } = useAuth();
  const { user } = useUser();

  useEffect(() => {
    let active = true;
    async function sync() {
      if (!isSignedIn || !user) {
        onTokenChange(null, null);
        return;
      }
      const token = await getToken();
      if (!active) return;
      onTokenChange(token, {
        id: user.id,
        email: user.primaryEmailAddress?.emailAddress ?? "",
        name: user.fullName || user.firstName || user.username || "Fan",
        role: "fan",
      });
    }
    void sync();
    return () => {
      active = false;
    };
  }, [getToken, isSignedIn, onTokenChange, user]);

  return (
    <div className="flex items-center gap-1.5">
      <Show when="signed-out">
        <SignInButton mode="modal">
          <button
            type="button"
            className="inline-flex min-h-[44px] items-center rounded-lg border border-zinc-200 px-2.5 text-xs font-semibold hover:bg-zinc-100 dark:border-zinc-800 dark:hover:bg-zinc-900"
          >
            Sign in
          </button>
        </SignInButton>
        <SignUpButton mode="modal">
          <button
            type="button"
            className="inline-flex min-h-[44px] items-center rounded-lg bg-accent px-2.5 text-xs font-bold text-zinc-950 hover:bg-accent-dark"
          >
            Sign up
          </button>
        </SignUpButton>
      </Show>
      <Show when="signed-in">
        <UserButton />
      </Show>
    </div>
  );
}
