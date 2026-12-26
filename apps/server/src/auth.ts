import argon2 from "argon2";
import jwt from "jsonwebtoken";
import { verifyToken as verifyClerkToken } from "@clerk/backend";
import type { FastifyReply, FastifyRequest } from "fastify";
import type { Role } from "@krikbuzz/schema";
import type { Database } from "./db/index.js";

export interface JwtPayload {
  sub: string;
  email: string;
  name: string;
  role: Role;
}

// argon2id tuned for Render Free (19 MiB memory, 2 iterations, parallelism 1)
const ARGON2_OPTIONS: argon2.Options & { raw?: false } = {
  type: argon2.argon2id,
  memoryCost: 19456, // 19 MiB in KiB
  timeCost: 2,
  parallelism: 1,
};

export async function hashPassword(password: string): Promise<string> {
  return argon2.hash(password, ARGON2_OPTIONS);
}

export async function verifyPassword(hash: string, password: string): Promise<boolean> {
  try {
    return await argon2.verify(hash, password);
  } catch {
    return false;
  }
}

export function signToken(payload: JwtPayload, secret: string): string {
  return jwt.sign(payload, secret, { expiresIn: "24h" });
}

export function verifyToken(token: string, secret: string): JwtPayload | null {
  try {
    const decoded = jwt.verify(token, secret);
    if (typeof decoded !== "object" || !decoded) return null;
    const p = decoded as Partial<JwtPayload>;
    if (!p.sub || !p.email || !p.name || (p.role !== "fan" && p.role !== "admin")) {
      return null;
    }
    return { sub: p.sub, email: p.email, name: p.name, role: p.role };
  } catch {
    return null;
  }
}

function extractBearer(req: FastifyRequest): string | null {
  const header = req.headers.authorization;
  if (!header || !header.startsWith("Bearer ")) return null;
  const token = header.slice(7).trim();
  return token || null;
}

export function createAuthHooks(
  jwtSecret: string,
  clerkSecretKey = "",
  db?: Database
) {
  /**
   * Verifies a Bearer token against:
   * 1. Krikbuzz HS256 JWT (used by required /api/auth/login & /api/auth/signup contract)
   * 2. Clerk session JWT (when CLERK_SECRET_KEY is configured), syncing the real user into Postgres
   */
  async function attachUser(req: FastifyRequest): Promise<JwtPayload | null> {
    const token = extractBearer(req);
    if (!token) return null;

    // 1. Check Krikbuzz JWT first (fast local verify)
    const localUser = verifyToken(token, jwtSecret);
    if (localUser) return localUser;

    // 2. Check Clerk session JWT (RS256 via @clerk/backend)
    if (clerkSecretKey) {
      try {
        const claims = await verifyClerkToken(token, { secretKey: clerkSecretKey });
        const clerkId = claims.sub;
        if (!clerkId) return null;

        const email =
          (typeof claims.email === "string" && claims.email) ||
          `${clerkId}@clerk.local`;
        const name =
          (typeof claims.name === "string" && claims.name) ||
          (typeof claims.first_name === "string" && claims.first_name) ||
          email.split("@")[0];

        let role: Role = "fan";
        if (db) {
          const existing = await db.query<{ role: Role; name: string }>(
            "SELECT role, name FROM users WHERE id = $1",
            [clerkId]
          );
          if (existing.rows[0]) {
            role = existing.rows[0].role;
          } else {
            await db.query(
              `INSERT INTO users (id, email, name, pass_hash, role)
               VALUES ($1, $2, $3, 'clerk-managed', 'fan')
               ON CONFLICT (email) DO NOTHING`,
              [clerkId, email.toLowerCase(), name]
            );
          }
        }

        return { sub: clerkId, email: email.toLowerCase(), name, role };
      } catch {
        return null;
      }
    }

    return null;
  }

  async function optionalAuth(req: FastifyRequest, _reply: FastifyReply) {
    (req as FastifyRequest & { user?: JwtPayload | null }).user = await attachUser(req);
  }

  async function requireAuth(req: FastifyRequest, reply: FastifyReply) {
    const user = await attachUser(req);
    if (!user) {
      return reply.code(401).send({
        error: { code: "UNAUTHORIZED", message: "Valid authentication token required." },
      });
    }
    (req as FastifyRequest & { user?: JwtPayload }).user = user;
  }

  async function requireAdmin(req: FastifyRequest, reply: FastifyReply) {
    const user = await attachUser(req);
    if (!user) {
      return reply.code(401).send({
        error: { code: "UNAUTHORIZED", message: "Valid authentication token required." },
      });
    }
    if (user.role !== "admin") {
      return reply.code(403).send({
        error: { code: "FORBIDDEN", message: "Admin role required." },
      });
    }
    (req as FastifyRequest & { user?: JwtPayload }).user = user;
  }

  return { optionalAuth, requireAuth, requireAdmin };
}
