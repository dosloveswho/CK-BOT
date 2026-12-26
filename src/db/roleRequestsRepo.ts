import { supabase, formatSupabaseError } from "./supabaseClient";
import { RoleRequestRow } from "../types";

export class RoleRequestsRepo {
  static async getById(id: string): Promise<RoleRequestRow | null> {
    const { data, error } = await supabase.from("role_requests").select("*").eq("id", id).maybeSingle();
    if (error) throw formatSupabaseError(`Failed to fetch role request ${id}`, error);
    return (data as RoleRequestRow) ?? null;
  }
}
