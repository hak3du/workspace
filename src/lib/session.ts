import { db } from "@/lib/db";

/**
 * Development-only demo identity.
 *
 * This repository does not yet implement a real authentication provider.
 * Never attribute production requests to a shared seeded account: doing so
 * makes every visitor the same principal and breaks authorization boundaries.
 */
export async function getSessionUser() {
  if (process.env.NODE_ENV === "production") {
    throw new Error(
      "Authentication is not configured. Demo identity is disabled in production."
    );
  }

  let user = await db.user.findUnique({ where: { handle: "@nova" } });
  if (!user) {
    user = await db.user.create({
      data: {
        handle: "@nova",
        displayName: "Nova Reyes",
        avatarEmoji: "🛸",
        avatarColor: "#8b5cf6",
        bio: "Explorer of the Quantum universe. Building at the edge of media and crypto.",
        role: "CREATOR",
        verified: true,
      },
    });
  }
  return user;
}

export async function ensureUserByHandle(
  handle: string,
  defaults: Partial<{
    displayName: string;
    avatarEmoji: string;
    avatarColor: string;
  }> = {}
) {
  if (process.env.NODE_ENV === "production") {
    throw new Error(
      "User provisioning is disabled until production authentication is configured."
    );
  }

  let user = await db.user.findUnique({ where: { handle } });
  if (!user) {
    user = await db.user.create({
      data: {
        handle,
        displayName: defaults.displayName ?? handle.replace("@", ""),
        avatarEmoji: defaults.avatarEmoji ?? "👾",
        avatarColor: defaults.avatarColor ?? "#22d3ee",
      },
    });
  }
  return user;
}
