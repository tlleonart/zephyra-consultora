import { mutation, query, internalMutation, internalQuery } from "./_generated/server";
import { ConvexError, v } from "convex/values";
import { Doc } from "./_generated/dataModel";
import { requireRole, AuthError, requireServerSecret } from "./model/auth";
import {
  hashPassword,
  verifyPassword,
  hashOpaqueToken,
  verifyOpaqueToken,
} from "./model/passwords";

// Strip the password hash before returning an adminUsers document to clients.
// Centralised so the type stays consistent across queries/mutations.
function stripPasswordHash(user: Doc<"adminUsers">): Omit<Doc<"adminUsers">, "passwordHash"> {
  const safe: Omit<Doc<"adminUsers">, "passwordHash"> & { passwordHash?: string } = { ...user };
  delete safe.passwordHash;
  return safe;
}

// list, getById, create, update and remove are called only by the backoffice
// server actions: they send the server secret and the account id taken from
// the signed session. Errors the screen explains carry a code, because
// production replaces the text of the others.

// ============================================
// QUERIES
// ============================================

export const getCurrentUser = internalQuery({
  args: { userId: v.optional(v.id("adminUsers")) },
  handler: async (ctx, args) => {
    if (!args.userId) return null;

    const user = await ctx.db.get(args.userId);
    if (!user || user.deletedAt || !user.isActive) {
      return null;
    }

    // Don't return password hash
    return stripPasswordHash(user);
  },
});

export const list = query({
  args: { serverSecret: v.string(), userId: v.id("adminUsers") },
  handler: async (ctx, args) => {
    await requireServerSecret(args.serverSecret);
    await requireRole(ctx, args.userId, "superadmin");

    const users = await ctx.db
      .query("adminUsers")
      .filter((q) => q.eq(q.field("deletedAt"), undefined))
      .collect();

    // Don't return password hashes
    return users.map(stripPasswordHash);
  },
});

export const getById = query({
  args: {
    serverSecret: v.string(),
    userId: v.id("adminUsers"),
    targetId: v.id("adminUsers"),
  },
  handler: async (ctx, args) => {
    await requireServerSecret(args.serverSecret);
    await requireRole(ctx, args.userId, "superadmin");

    const user = await ctx.db.get(args.targetId);
    if (!user || user.deletedAt) return null;

    return stripPasswordHash(user);
  },
});

// ============================================
// MUTATIONS
// ============================================

export const login = mutation({
  args: {
    email: v.string(),
    password: v.string(),
  },
  handler: async (ctx, args) => {
    const user = await ctx.db
      .query("adminUsers")
      .withIndex("by_email", (q) => q.eq("email", args.email.toLowerCase()))
      .first();

    if (!user || user.deletedAt || !user.isActive) {
      throw new AuthError("Credenciales inválidas");
    }

    const result = await verifyPassword(args.password, user.passwordHash);
    if (!result.valid) {
      throw new AuthError("Credenciales inválidas");
    }

    // Lazy migration: legacy SHA-256 rows get rehashed to argon2id transparently.
    const patch: { lastLoginAt: number; passwordHash?: string } = {
      lastLoginAt: Date.now(),
    };
    if (result.needsRehash) {
      patch.passwordHash = await hashPassword(args.password);
    }
    await ctx.db.patch(user._id, patch);

    return stripPasswordHash(user);
  },
});

export const create = mutation({
  args: {
    serverSecret: v.string(),
    userId: v.id("adminUsers"),
    email: v.string(),
    name: v.string(),
    password: v.string(),
    role: v.union(v.literal("superadmin"), v.literal("admin")),
  },
  handler: async (ctx, args) => {
    await requireServerSecret(args.serverSecret);
    await requireRole(ctx, args.userId, "superadmin");

    const email = args.email.toLowerCase().trim();

    // Check if email already exists
    const existing = await ctx.db
      .query("adminUsers")
      .withIndex("by_email", (q) => q.eq("email", email))
      .first();

    if (existing) {
      throw new ConvexError({ code: "EMAIL_TAKEN" });
    }

    // Validate password
    if (args.password.length < 8) {
      throw new Error("La contraseña debe tener al menos 8 caracteres");
    }

    const passwordHash = await hashPassword(args.password);

    const id = await ctx.db.insert("adminUsers", {
      email,
      name: args.name.trim(),
      passwordHash,
      role: args.role,
      isActive: true,
      createdAt: Date.now(),
    });

    return id;
  },
});

export const update = mutation({
  args: {
    serverSecret: v.string(),
    userId: v.id("adminUsers"),
    targetId: v.id("adminUsers"),
    email: v.optional(v.string()),
    name: v.optional(v.string()),
    password: v.optional(v.string()),
    role: v.optional(v.union(v.literal("superadmin"), v.literal("admin"))),
    isActive: v.optional(v.boolean()),
  },
  handler: async (ctx, args) => {
    await requireServerSecret(args.serverSecret);
    await requireRole(ctx, args.userId, "superadmin");

    const user = await ctx.db.get(args.targetId);
    if (!user || user.deletedAt) {
      throw new ConvexError({ code: "USER_NOT_FOUND" });
    }

    // Prevent superadmin from demoting themselves
    if (
      args.userId === args.targetId &&
      args.role &&
      args.role !== "superadmin"
    ) {
      throw new Error("No puedes cambiar tu propio rol");
    }

    const updates: Partial<typeof user> = {};

    if (args.email) {
      const email = args.email.toLowerCase().trim();
      if (email !== user.email) {
        const existing = await ctx.db
          .query("adminUsers")
          .withIndex("by_email", (q) => q.eq("email", email))
          .first();
        if (existing) {
          throw new ConvexError({ code: "EMAIL_TAKEN" });
        }
        updates.email = email;
      }
    }

    if (args.name) updates.name = args.name.trim();
    if (args.role) updates.role = args.role;
    if (args.isActive !== undefined) updates.isActive = args.isActive;

    if (args.password) {
      if (args.password.length < 8) {
        throw new Error("La contraseña debe tener al menos 8 caracteres");
      }
      updates.passwordHash = await hashPassword(args.password);
    }

    await ctx.db.patch(args.targetId, updates);
  },
});

export const remove = mutation({
  args: {
    serverSecret: v.string(),
    userId: v.id("adminUsers"),
    targetId: v.id("adminUsers"),
  },
  handler: async (ctx, args) => {
    await requireServerSecret(args.serverSecret);
    await requireRole(ctx, args.userId, "superadmin");

    // Prevent deleting yourself
    if (args.userId === args.targetId) {
      throw new Error("No puedes eliminarte a ti mismo");
    }

    const user = await ctx.db.get(args.targetId);
    if (!user || user.deletedAt) {
      throw new ConvexError({ code: "USER_NOT_FOUND" });
    }

    await ctx.db.patch(args.targetId, {
      deletedAt: Date.now(),
      deletedBy: args.userId,
    });
  },
});

// ============================================
// PASSWORD RESET
// ============================================

// At most this many reset requests per admin per window. Past it no token is
// minted and the reply is the same one an unknown email gets.
const RESET_REQUESTS_PER_WINDOW = 3;
const RESET_WINDOW_MS = 60 * 60 * 1000; // 1 hour

export const requestPasswordReset = mutation({
  args: { email: v.string(), serverSecret: v.string() },
  handler: async (ctx, args) => {
    await requireServerSecret(args.serverSecret);

    const email = args.email.toLowerCase().trim();
    const user = await ctx.db
      .query("adminUsers")
      .withIndex("by_email", (q) => q.eq("email", email))
      .first();

    // Always return success to prevent email enumeration
    if (!user || user.deletedAt || !user.isActive) {
      return { success: true };
    }

    const now = Date.now();
    const windowStart = now - RESET_WINDOW_MS;
    const existingTokens = await ctx.db
      .query("passwordResetTokens")
      .withIndex("by_user", (q) => q.eq("adminUserId", user._id))
      .collect();
    const recentTokens = existingTokens.filter(
      (token) => token._creationTime >= windowStart
    );

    // Rate limit: same reply as an unknown email, nothing minted, no mail.
    if (recentTokens.length >= RESET_REQUESTS_PER_WINDOW) {
      return { success: true };
    }

    // Rows older than the window are dropped (they already expired). Recent
    // rows are kept so they count toward the limit, but expired right now so
    // only the newest link works, same as when they were deleted.
    for (const token of existingTokens) {
      if (token._creationTime < windowStart) {
        await ctx.db.delete(token._id);
      } else if (token.expiresAt >= now) {
        await ctx.db.patch(token._id, { expiresAt: now - 1 });
      }
    }

    // HMAC-SHA-256 of the random opaque token (Q6 lock — argon2 is the wrong
    // tool for opaque random tokens).
    const rawToken = crypto.randomUUID();
    const tokenHash = await hashOpaqueToken(rawToken);

    await ctx.db.insert("passwordResetTokens", {
      adminUserId: user._id,
      tokenHash,
      expiresAt: now + RESET_WINDOW_MS, // 1 hour
    });

    // Only what the email needs (done via server action). No userId.
    return {
      success: true,
      token: rawToken,
      userName: user.name,
      userEmail: user.email,
    };
  },
});

export const resetPassword = mutation({
  args: {
    token: v.string(),
    newPassword: v.string(),
  },
  handler: async (ctx, args) => {
    if (args.newPassword.length < 8) {
      throw new Error("La contraseña debe tener al menos 8 caracteres");
    }

    // Fast path: lookup by HMAC hash on the by_token index.
    const hmacHash = await hashOpaqueToken(args.token);
    let tokenRecord = await ctx.db
      .query("passwordResetTokens")
      .withIndex("by_token", (q) => q.eq("tokenHash", hmacHash))
      .first();

    // Legacy fallback: scan candidate rows by lazy verify if HMAC missed.
    // Tokens are single-use + short-lived, so legacy rows drain quickly.
    let isLegacyToken = false;
    if (!tokenRecord) {
      const candidates = await ctx.db.query("passwordResetTokens").collect();
      for (const candidate of candidates) {
        const verdict = await verifyOpaqueToken(args.token, candidate.tokenHash);
        if (verdict.valid) {
          tokenRecord = candidate;
          isLegacyToken = verdict.isLegacy;
          break;
        }
      }
    }

    if (!tokenRecord) {
      throw new Error("Token inválido o expirado");
    }

    if (tokenRecord.usedAt) {
      throw new Error("Este enlace ya fue utilizado");
    }

    if (tokenRecord.expiresAt < Date.now()) {
      throw new Error("El enlace ha expirado");
    }

    const user = await ctx.db.get(tokenRecord.adminUserId);
    if (!user || user.deletedAt || !user.isActive) {
      throw new Error("Usuario no encontrado");
    }

    // Update password to argon2id.
    const newPasswordHash = await hashPassword(args.newPassword);
    await ctx.db.patch(user._id, { passwordHash: newPasswordHash });

    // Mark token as used. Legacy token rows are single-use so we do not
    // bother re-hashing them to HMAC; usedAt closes the row.
    void isLegacyToken;
    await ctx.db.patch(tokenRecord._id, { usedAt: Date.now() });

    return { success: true };
  },
});

// ============================================
// SEED (internal mutation)
// ============================================

export const seedSuperAdmin = internalMutation({
  handler: async (ctx) => {
    const existing = await ctx.db
      .query("adminUsers")
      .withIndex("by_email", (q) =>
        q.eq("email", "admin@zephyraconsultora.com")
      )
      .first();

    if (existing) {
      console.log("Super admin already exists");
      return;
    }

    // Dev-only bootstrap. The default password MUST come from env so no
    // shared literal lives in the repo. Operators set DEV_ADMIN_DEFAULT_PASSWORD
    // in .env.local (gitignored) before running this internal mutation.
    const seedPassword = process.env.DEV_ADMIN_DEFAULT_PASSWORD;
    if (!seedPassword) {
      throw new Error(
        "DEV_ADMIN_DEFAULT_PASSWORD is not set; refusing to seed super admin with a known literal."
      );
    }
    const passwordHash = await hashPassword(seedPassword);

    await ctx.db.insert("adminUsers", {
      email: "admin@zephyraconsultora.com",
      name: "Super Admin",
      passwordHash,
      role: "superadmin",
      isActive: true,
      createdAt: Date.now(),
    });

    console.log("Super admin created successfully");
  },
});
