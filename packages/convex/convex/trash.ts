import { mutation, MutationCtx, query } from "./_generated/server";
import { v } from "convex/values";
import { Id } from "./_generated/dataModel";
import { requireAuth, requireRole, requireServerSecret } from "./model/auth";

type EntityType = 'blogPosts' | 'teamMembers' | 'projects' | 'services' | 'clients' | 'alliances' | 'adminUsers';

interface TrashItem {
  _id: string;
  entityType: EntityType;
  name: string;
  deletedAt: number;
  deletedByName?: string;
}

// ============================================
// ACCESS
// ============================================

// These functions are called only by the backoffice server actions: they send
// the server secret and the account id taken from the signed session.

/** Content needs an active account; panel accounts need a superadmin. */
const requireTrashWriter = async (
  ctx: MutationCtx,
  args: {
    serverSecret: string;
    userId: Id<"adminUsers">;
    entityType: EntityType;
  }
) => {
  await requireServerSecret(args.serverSecret);
  return requireRole(
    ctx,
    args.userId,
    args.entityType === "adminUsers" ? "superadmin" : "admin"
  );
};

/** Resolves `entityId` within `table`; the document must be in the trash. */
const requireTrashedId = async <T extends EntityType>(
  ctx: MutationCtx,
  table: T,
  entityId: string
): Promise<Id<T>> => {
  const id = ctx.db.normalizeId(table, entityId);
  const doc = id && (await ctx.db.get(id));
  if (!id || !doc || doc.deletedAt === undefined) {
    throw new Error("El elemento no está en la papelera");
  }
  return id;
};

// ============================================
// QUERIES
// ============================================

export const list = query({
  args: { serverSecret: v.string(), userId: v.id("adminUsers") },
  handler: async (ctx, args): Promise<TrashItem[]> => {
    await requireServerSecret(args.serverSecret);
    await requireAuth(ctx, args.userId);

    const trashItems: TrashItem[] = [];

    // Fetch deleted blog posts
    const deletedBlogPosts = await ctx.db
      .query("blogPosts")
      .filter((q) => q.neq(q.field("deletedAt"), undefined))
      .collect();

    for (const post of deletedBlogPosts) {
      let deletedByName: string | undefined;
      if (post.deletedBy) {
        const deleter = await ctx.db.get(post.deletedBy);
        deletedByName = deleter?.name;
      }
      trashItems.push({
        _id: post._id,
        entityType: 'blogPosts',
        name: post.title,
        deletedAt: post.deletedAt!,
        deletedByName,
      });
    }

    // Fetch deleted team members
    const deletedTeamMembers = await ctx.db
      .query("teamMembers")
      .filter((q) => q.neq(q.field("deletedAt"), undefined))
      .collect();

    for (const member of deletedTeamMembers) {
      let deletedByName: string | undefined;
      if (member.deletedBy) {
        const deleter = await ctx.db.get(member.deletedBy);
        deletedByName = deleter?.name;
      }
      trashItems.push({
        _id: member._id,
        entityType: 'teamMembers',
        name: member.name,
        deletedAt: member.deletedAt!,
        deletedByName,
      });
    }

    // Fetch deleted projects
    const deletedProjects = await ctx.db
      .query("projects")
      .filter((q) => q.neq(q.field("deletedAt"), undefined))
      .collect();

    for (const project of deletedProjects) {
      let deletedByName: string | undefined;
      if (project.deletedBy) {
        const deleter = await ctx.db.get(project.deletedBy);
        deletedByName = deleter?.name;
      }
      trashItems.push({
        _id: project._id,
        entityType: 'projects',
        name: project.title,
        deletedAt: project.deletedAt!,
        deletedByName,
      });
    }

    // Fetch deleted services
    const deletedServices = await ctx.db
      .query("services")
      .filter((q) => q.neq(q.field("deletedAt"), undefined))
      .collect();

    for (const service of deletedServices) {
      let deletedByName: string | undefined;
      if (service.deletedBy) {
        const deleter = await ctx.db.get(service.deletedBy);
        deletedByName = deleter?.name;
      }
      trashItems.push({
        _id: service._id,
        entityType: 'services',
        name: service.title,
        deletedAt: service.deletedAt!,
        deletedByName,
      });
    }

    // Fetch deleted clients
    const deletedClients = await ctx.db
      .query("clients")
      .filter((q) => q.neq(q.field("deletedAt"), undefined))
      .collect();

    for (const client of deletedClients) {
      let deletedByName: string | undefined;
      if (client.deletedBy) {
        const deleter = await ctx.db.get(client.deletedBy);
        deletedByName = deleter?.name;
      }
      trashItems.push({
        _id: client._id,
        entityType: 'clients',
        name: client.name,
        deletedAt: client.deletedAt!,
        deletedByName,
      });
    }

    // Fetch deleted alliances
    const deletedAlliances = await ctx.db
      .query("alliances")
      .filter((q) => q.neq(q.field("deletedAt"), undefined))
      .collect();

    for (const alliance of deletedAlliances) {
      let deletedByName: string | undefined;
      if (alliance.deletedBy) {
        const deleter = await ctx.db.get(alliance.deletedBy);
        deletedByName = deleter?.name;
      }
      trashItems.push({
        _id: alliance._id,
        entityType: 'alliances',
        name: alliance.name,
        deletedAt: alliance.deletedAt!,
        deletedByName,
      });
    }

    // Fetch deleted admin users
    const deletedAdminUsers = await ctx.db
      .query("adminUsers")
      .filter((q) => q.neq(q.field("deletedAt"), undefined))
      .collect();

    for (const user of deletedAdminUsers) {
      let deletedByName: string | undefined;
      if (user.deletedBy) {
        const deleter = await ctx.db.get(user.deletedBy);
        deletedByName = deleter?.name;
      }
      trashItems.push({
        _id: user._id,
        entityType: 'adminUsers',
        name: `${user.name} (${user.email})`,
        deletedAt: user.deletedAt!,
        deletedByName,
      });
    }

    // Sort by deletedAt descending (most recent first)
    return trashItems.sort((a, b) => b.deletedAt - a.deletedAt);
  },
});

// ============================================
// MUTATIONS
// ============================================

export const restore = mutation({
  args: {
    entityType: v.union(
      v.literal("blogPosts"),
      v.literal("teamMembers"),
      v.literal("projects"),
      v.literal("services"),
      v.literal("clients"),
      v.literal("alliances"),
      v.literal("adminUsers")
    ),
    entityId: v.string(),
    serverSecret: v.string(),
    userId: v.id("adminUsers"),
  },
  handler: async (ctx, args) => {
    await requireTrashWriter(ctx, args);

    // Per-branch narrowing: `entityId` arrives as string from the mutation
    // boundary and is resolved against the table picked by `entityType`.
    const restorePatch = { deletedAt: undefined, deletedBy: undefined };
    switch (args.entityType) {
      case "blogPosts":
        await ctx.db.patch(
          await requireTrashedId(ctx, "blogPosts", args.entityId),
          restorePatch
        );
        break;
      case "teamMembers":
        await ctx.db.patch(
          await requireTrashedId(ctx, "teamMembers", args.entityId),
          restorePatch
        );
        break;
      case "projects":
        await ctx.db.patch(
          await requireTrashedId(ctx, "projects", args.entityId),
          restorePatch
        );
        break;
      case "services":
        await ctx.db.patch(
          await requireTrashedId(ctx, "services", args.entityId),
          restorePatch
        );
        break;
      case "clients":
        await ctx.db.patch(
          await requireTrashedId(ctx, "clients", args.entityId),
          restorePatch
        );
        break;
      case "alliances":
        await ctx.db.patch(
          await requireTrashedId(ctx, "alliances", args.entityId),
          restorePatch
        );
        break;
      case "adminUsers":
        await ctx.db.patch(
          await requireTrashedId(ctx, "adminUsers", args.entityId),
          restorePatch
        );
        break;
    }
  },
});

export const permanentDelete = mutation({
  args: {
    entityType: v.union(
      v.literal("blogPosts"),
      v.literal("teamMembers"),
      v.literal("projects"),
      v.literal("services"),
      v.literal("clients"),
      v.literal("alliances"),
      v.literal("adminUsers")
    ),
    entityId: v.string(),
    serverSecret: v.string(),
    userId: v.id("adminUsers"),
  },
  handler: async (ctx, args) => {
    const actor = await requireTrashWriter(ctx, args);

    // Per-branch narrowing: the string `entityId` is resolved against the
    // table chosen by `entityType` so ctx.db.delete stays type-checked.
    switch (args.entityType) {
      case "blogPosts":
        await ctx.db.delete(
          await requireTrashedId(ctx, "blogPosts", args.entityId)
        );
        break;
      case "teamMembers":
        await ctx.db.delete(
          await requireTrashedId(ctx, "teamMembers", args.entityId)
        );
        break;
      case "projects": {
        const projectId = await requireTrashedId(ctx, "projects", args.entityId);
        // Also delete related achievements
        const achievements = await ctx.db
          .query("projectAchievements")
          .withIndex("by_project", (q) => q.eq("projectId", projectId))
          .collect();
        for (const achievement of achievements) {
          await ctx.db.delete(achievement._id);
        }
        await ctx.db.delete(projectId);
        break;
      }
      case "services":
        await ctx.db.delete(
          await requireTrashedId(ctx, "services", args.entityId)
        );
        break;
      case "clients":
        await ctx.db.delete(
          await requireTrashedId(ctx, "clients", args.entityId)
        );
        break;
      case "alliances":
        await ctx.db.delete(
          await requireTrashedId(ctx, "alliances", args.entityId)
        );
        break;
      case "adminUsers":
        if (ctx.db.normalizeId("adminUsers", args.entityId) === actor._id) {
          throw new Error("No puedes eliminarte a ti mismo");
        }
        await ctx.db.delete(
          await requireTrashedId(ctx, "adminUsers", args.entityId)
        );
        break;
    }
  },
});
