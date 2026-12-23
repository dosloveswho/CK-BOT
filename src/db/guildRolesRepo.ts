import { supabase, formatSupabaseError } from "./supabaseClient";

export interface GuildRoleUpsertInput {
  role_id: string;
  name: string;
  color: number;
  position: number;
  allowlisted: boolean;
}

export class GuildRolesRepo {
  /** Upsert synced Discord role metadata into guild_roles_cache. */
  static async upsertRoles(roles: GuildRoleUpsertInput[]): Promise<void> {
    if (roles.length === 0) return;
    const { error } = await supabase.from("guild_roles_cache").upsert(roles, { onConflict: "role_id" });
    if (error) throw formatSupabaseError("Failed to upsert guild_roles_cache", error);
  }

  /** Delete a single role from guild_roles_cache. */
  static async deleteRole(roleId: string): Promise<void> {
    const { error } = await supabase.from("guild_roles_cache").delete().eq("role_id", roleId);
    if (error) throw formatSupabaseError(`Failed to delete role ${roleId} from guild_roles_cache`, error);
  }

  /** Delete cached roles whose role_id is not present in validRoleIds (safe when empty). */
  static async pruneMissingAllowlisted(validRoleIds: string[]): Promise<void> {
    if (validRoleIds.length === 0) {
      const { error } = await supabase.from("guild_roles_cache").delete().neq("role_id", "");
      if (error) throw formatSupabaseError("Failed to clear guild_roles_cache", error);
      return;
    }

    const { data, error: fetchError } = await supabase.from("guild_roles_cache").select("role_id");
    if (fetchError) throw formatSupabaseError("Failed to list guild_roles_cache for pruning", fetchError);

    const validSet = new Set(validRoleIds);
    const staleIds = ((data as Array<{ role_id: string }>) ?? []).map((r) => r.role_id).filter((id) => !validSet.has(id));
    if (staleIds.length === 0) return;

    const { error: deleteError } = await supabase.from("guild_roles_cache").delete().in("role_id", staleIds);
    if (deleteError) throw formatSupabaseError("Failed to prune stale roles from guild_roles_cache", deleteError);
  }
}
