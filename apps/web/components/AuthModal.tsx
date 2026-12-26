"use client";

import { useState } from "react";
import type { PublicUser } from "@krikbuzz/schema";
import { api, ApiError, saveStoredAuth } from "../lib/api";

interface AuthModalProps {
  open: boolean;
  onClose: () => void;
  onAuth: (token: string, user: PublicUser) => void;
}

export function AuthModal({ open, onClose, onAuth }: AuthModalProps) {
  const [mode, setMode] = useState<"login" | "signup">("login");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [name, setName] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  if (!open) return null;

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const res =
        mode === "login"
          ? await api.login(email, password)
          : await api.signup(email, password, name);
      saveStoredAuth(res.token, res.user);
      onAuth(res.token, res.user);
      onClose();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Authentication failed.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="auth-title"
    >
      <div className="w-full max-w-sm rounded-2xl border border-zinc-200 bg-white p-5 shadow-2xl dark:border-zinc-800 dark:bg-zinc-900">
        <div className="mb-4 flex items-center justify-between">
          <h2 id="auth-title" className="text-lg font-bold">
            {mode === "login" ? "Sign in to Krikbuzz Live" : "Create Fan Account"}
          </h2>
          <button
            type="button"
            onClick={onClose}
            className="flex h-11 w-11 items-center justify-center rounded-lg text-zinc-500 hover:bg-zinc-100 dark:hover:bg-zinc-800"
            aria-label="Close dialog"
          >
            ✕
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-3">
          {mode === "signup" && (
            <div>
              <label className="mb-1 block text-xs font-medium text-zinc-500">Display Name</label>
              <input
                type="text"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Your fan name"
                className="min-h-[44px] w-full rounded-lg border border-zinc-300 bg-transparent px-3 text-sm dark:border-zinc-700"
              />
            </div>
          )}
          <div>
            <label className="mb-1 block text-xs font-medium text-zinc-500">Email</label>
            <input
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="fan@krikbuzz.local"
              className="min-h-[44px] w-full rounded-lg border border-zinc-300 bg-transparent px-3 text-sm dark:border-zinc-700"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-zinc-500">Password</label>
            <input
              type="password"
              required
              minLength={6}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="At least 6 characters"
              className="min-h-[44px] w-full rounded-lg border border-zinc-300 bg-transparent px-3 text-sm dark:border-zinc-700"
            />
          </div>

          {error && (
            <p className="rounded-lg bg-red-500/10 px-3 py-2 text-xs text-red-600 dark:text-red-400">
              {error}
            </p>
          )}

          <button
            type="submit"
            disabled={loading}
            className="min-h-[44px] w-full rounded-lg bg-accent font-semibold text-zinc-950 transition hover:bg-accent-dark disabled:opacity-60"
          >
            {loading ? "Please wait..." : mode === "login" ? "Sign In" : "Create Account"}
          </button>
        </form>

        <div className="mt-4 flex flex-col gap-2 border-t border-zinc-200 pt-3 text-center text-xs text-zinc-500 dark:border-zinc-800">
          <button
            type="button"
            onClick={() => {
              setMode(mode === "login" ? "signup" : "login");
              setError(null);
            }}
            className="min-h-[44px] font-medium text-accent hover:underline"
          >
            {mode === "login" ? "New here? Create a free fan account" : "Already have an account? Sign in"}
          </button>
          <p className="text-[11px]">Points only — no real money or wagering.</p>
        </div>
      </div>
    </div>
  );
}
