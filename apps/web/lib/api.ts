import type {
  AskResponse,
  AuthResponse,
  BallMessage,
  ChatMessage,
  LeaderboardResponse,
  MatchStateSnapshot,
  PredictionBucket,
  PredictionRecord,
  PublicUser,
} from "@krikbuzz/schema";

export const API_BASE =
  process.env.NEXT_PUBLIC_API_URL?.replace(/\/+$/, "") || "http://localhost:4000";

export const WS_BASE =
  process.env.NEXT_PUBLIC_WS_URL?.replace(/\/+$/, "") || "ws://localhost:4000/ws";

export const MATCH_ID = process.env.NEXT_PUBLIC_MATCH_ID || "demo";

const TOKEN_KEY = "krikbuzz_token";
const USER_KEY = "krikbuzz_user";

export function loadStoredAuth(): { token: string | null; user: PublicUser | null } {
  if (typeof window === "undefined") return { token: null, user: null };
  try {
    const token = localStorage.getItem(TOKEN_KEY);
    const rawUser = localStorage.getItem(USER_KEY);
    return { token, user: rawUser ? (JSON.parse(rawUser) as PublicUser) : null };
  } catch {
    return { token: null, user: null };
  }
}

export function saveStoredAuth(token: string, user: PublicUser): void {
  localStorage.setItem(TOKEN_KEY, token);
  localStorage.setItem(USER_KEY, JSON.stringify(user));
}

export function clearStoredAuth(): void {
  localStorage.removeItem(TOKEN_KEY);
  localStorage.removeItem(USER_KEY);
}

export class ApiError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string
  ) {
    super(message);
  }
}

async function apiFetch<T>(
  path: string,
  options: RequestInit = {},
  token?: string | null
): Promise<T> {
  const headers: Record<string, string> = {
    ...(options.body ? { "Content-Type": "application/json" } : {}),
    ...(options.headers as Record<string, string> | undefined),
  };
  if (token) headers.Authorization = `Bearer ${token}`;

  const res = await fetch(`${API_BASE}${path}`, {
    ...options,
    headers,
    cache: "no-store",
  });
  const text = await res.text();
  const data = text ? JSON.parse(text) : {};
  if (!res.ok) {
    const errObj = data?.error;
    throw new ApiError(
      res.status,
      errObj?.code ?? "ERROR",
      errObj?.message ?? `Request failed (${res.status})`
    );
  }
  return data as T;
}

export const api = {
  signup(email: string, password: string, name: string) {
    return apiFetch<AuthResponse>("/api/auth/signup", {
      method: "POST",
      body: JSON.stringify({ email, password, name }),
    });
  },
  login(email: string, password: string) {
    return apiFetch<AuthResponse>("/api/auth/login", {
      method: "POST",
      body: JSON.stringify({ email, password }),
    });
  },
  getState(matchId = MATCH_ID) {
    return apiFetch<{ state: MatchStateSnapshot }>(`/api/matches/${matchId}/state`);
  },
  getBalls(since: number, matchId = MATCH_ID) {
    return apiFetch<{ balls: BallMessage[] }>(`/api/matches/${matchId}/balls?since=${since}`);
  },
  getChat(matchId = MATCH_ID) {
    return apiFetch<{ messages: ChatMessage[] }>(`/api/matches/${matchId}/chat`);
  },
  getCommentary(matchId = MATCH_ID) {
    return apiFetch<{
      commentary: Array<{
        type: "commentary";
        matchId: string;
        seq: number;
        text: string;
        source: "gemini" | "groq" | "template" | "cache";
        ts: number;
      }>;
    }>(`/api/matches/${matchId}/commentary`);
  },
  getLeaderboard(token?: string | null, matchId = MATCH_ID) {
    return apiFetch<LeaderboardResponse>(`/api/matches/${matchId}/leaderboard`, {}, token);
  },
  getMyPredictions(token: string, matchId = MATCH_ID) {
    return apiFetch<{ predictions: PredictionRecord[] }>(
      `/api/matches/${matchId}/predictions/me`,
      {},
      token
    );
  },
  submitPrediction(
    token: string,
    payload: { innings: number; over: number; bucket: PredictionBucket },
    matchId = MATCH_ID
  ) {
    return apiFetch<{ prediction: PredictionRecord }>(
      `/api/matches/${matchId}/predictions`,
      { method: "POST", body: JSON.stringify(payload) },
      token
    );
  },
  sendChat(token: string, text: string, matchId = MATCH_ID) {
    return apiFetch<{ message: ChatMessage }>(
      `/api/matches/${matchId}/chat`,
      { method: "POST", body: JSON.stringify({ text }) },
      token
    );
  },
  ask(token: string, question: string, matchId = MATCH_ID) {
    return apiFetch<AskResponse>(
      `/api/matches/${matchId}/ask`,
      { method: "POST", body: JSON.stringify({ question }) },
      token
    );
  },
  simulate(token: string, count = 1, matchId = MATCH_ID) {
    return apiFetch<{ count: number; balls: BallMessage[] }>(
      `/api/matches/${matchId}/simulate`,
      { method: "POST", body: JSON.stringify({ count }) },
      token
    );
  },
};
