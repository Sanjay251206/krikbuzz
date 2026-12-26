import argon2 from "argon2";
import jwt from "jsonwebtoken";
import type { FastifyReply, FastifyRequest } from "fastify";
import type { Role } from "@krikbuzz/schema";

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

export function createAuthHooks(jwtSecret: string) {
  function attachUser(req: FastifyRequest): JwtPayload | null {
    const token = extractBearer(req);
    if (!token) return null;
    return verifyToken(token, jwtSecret);
  }

  async function optionalAuth(req: FastifyRequest, _reply: FastifyReply) {
    (req as FastifyRequest & { user?: JwtPayload | null }).user = attachUser(req);
  }

  async function requireAuth(req: FastifyRequest, reply: FastifyReply) {
    const user = attachUser(req);
    if (!user) {
      return reply.code(401).send({
        error: { code: "UNAUTHORIZED", message: "Valid authentication token required." },
      });
    }
    (req as FastifyRequest & { user?: JwtPayload }).user = user;
  }

  async function requireAdmin(req: FastifyRequest, reply: FastifyReply) {
    const user = attachUser(req);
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
