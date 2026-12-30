import { supabase, formatSupabaseError } from "./supabaseClient";

export interface GuildMemberCacheInput {
  user_id: string;
  username: string;
  global_name: string | null;
  nickname: string | null;
  avatar: string | null;
  highest_role_id: string | null;
  highest_role_name: string | null;
  role_ids: string[];
  joined_at: string | null;
}

const UPSERT_CHUNK_SIZE = 200;

export class GuildMembersRepo {
  static async upsertMembers(members: GuildMemberCacheInput[]): Promise<void> {
    for (let i = 0; i < members.length; i += UPSERT_CHUNK_SIZE) {
      const chunk = members.slice(i, i + UPSERT_CHUNK_SIZE);
      const { error } = await supabase.from("guild_members_cache").upsert(chunk, { onConflict: "user_id" });
      if (error) throw formatSupabaseError("Failed to upsert guild members cache", error);
    }
  }

  static async deleteMember(userId: string): Promise<void> {
    const { error } = await supabase.from("guild_members_cache").delete().eq("user_id", userId);
    if (error) throw formatSupabaseError(`Failed to delete guild member ${userId} from cache`, error);
  }

  static async setDivision(userId: string, division: string | null): Promise<void> {
    const { error } = await supabase
      .from("guild_members_cache")
      .update({ division })
      .eq("user_id", userId);
    if (error) throw formatSupabaseError(`Failed to update division for ${userId}`, error);
  }

  static async pruneMissingMembers(validUserIds: string[]): Promise<void> {
    const validSet = new Set(validUserIds);
    const { data, error } = await supabase.from("guild_members_cache").select("user_id");
    if (error) throw formatSupabaseError("Failed to read guild members cache for pruning", error);

    const staleIds = ((data as Array<{ user_id: string }>) ?? [])
      .map((row) => row.user_id)
      .filter((id) => !validSet.has(id));

    for (let i = 0; i < staleIds.length; i += UPSERT_CHUNK_SIZE) {
      const chunk = staleIds.slice(i, i + UPSERT_CHUNK_SIZE);
      const { error: delError } = await supabase.from("guild_members_cache").delete().in("user_id", chunk);
      if (delError) throw formatSupabaseError("Failed to prune stale guild members cache rows", delError);
    }
  }
}
