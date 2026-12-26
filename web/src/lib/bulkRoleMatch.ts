import type { GuildRoleCacheRow } from "./types";

export interface MatchableMember {
  user_id: string;
  username: string;
  global_name: string | null;
  nickname: string | null;
  highest_role_id: string | null;
  highest_role_name: string | null;
  character_name: string | null;
  application_id: string | null;
  assigned_role_id: string | null;
}

export interface BulkRoleEntryInput {
  userId?: string | null;
  name?: string | null;
  roleId?: string | null;
  roleName?: string | null;
  role?: string | null;
  reason?: string | null;
}

export type BulkRowStatus =
  | "ready"
  | "already_at_role"
  | "member_not_found"
  | "ambiguous_member"
  | "role_not_found"
  | "ambiguous_role"
  | "display_only_role"
  | "duplicate_user"
  | "invalid_entry";

export interface BulkPreviewRow {
  index: number;
  inputName: string | null;
  inputUserId: string | null;
  inputRole: string | null;
  reason: string | null;
  status: BulkRowStatus;
  message: string;
  matchedUserId: string | null;
  matchedDisplayName: string | null;
  matchedUsername: string | null;
  currentRoleId: string | null;
  currentRoleName: string | null;
  targetRoleId: string | null;
  targetRoleName: string | null;
  applicationId: string | null;
  candidates?: string[];
}

export function normalizeLoose(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/[._-]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function memberSearchFields(m: MatchableMember): string[] {
  // Match strictly against live Discord member names (server nickname, display name, username).
  return [m.nickname, m.global_name, m.username]
    .filter((v): v is string => typeof v === "string" && v.trim().length > 0)
    .map(normalizeLoose);
}

function displayLabel(m: MatchableMember): string {
  return m.nickname || m.global_name || m.username;
}

function resolveMember(
  entry: BulkRoleEntryInput,
  members: MatchableMember[],
  memberById: Map<string, MatchableMember>,
):
  | { ok: true; member: MatchableMember }
  | { ok: false; status: "member_not_found" | "ambiguous_member" | "invalid_entry"; message: string; candidates?: string[] } {
  const userId = entry.userId?.trim() || "";
  const name = entry.name?.trim() || "";

  if (!userId && !name) {
    return { ok: false, status: "invalid_entry", message: "Missing both userId and name." };
  }

  if (userId) {
    const exact = memberById.get(userId);
    if (!exact) {
      return { ok: false, status: "member_not_found", message: `No synced member with userId ${userId}.` };
    }
    return { ok: true, member: exact };
  }

  const targetNorm = normalizeLoose(name);
  if (!targetNorm) {
    return { ok: false, status: "invalid_entry", message: "Name is empty." };
  }

  // 1. Exact loose match across character_name / nickname / global_name / username.
  const exactMatches = members.filter((m) => memberSearchFields(m).includes(targetNorm));
  if (exactMatches.length === 1) {
    return { ok: true, member: exactMatches[0] };
  }
  if (exactMatches.length > 1) {
    return {
      ok: false,
      status: "ambiguous_member",
      message: `Multiple members exactly match "${name}". Use full name or userId.`,
      candidates: exactMatches.slice(0, 5).map((m) => `${displayLabel(m)} (@${m.username})`),
    };
  }

  // 2. Partial substring match (e.g., "Zaid" -> "Zaid Marwan").
  const compactTarget = targetNorm.replace(/\s+/g, "");
  const partialMatches = members.filter((m) =>
    memberSearchFields(m).some(
      (field) => field.includes(targetNorm) || field.replace(/\s+/g, "").includes(compactTarget),
    ),
  );
  if (partialMatches.length === 1) {
    return { ok: true, member: partialMatches[0] };
  }
  if (partialMatches.length > 1) {
    return {
      ok: false,
      status: "ambiguous_member",
      message: `"${name}" matches ${partialMatches.length} members. Be more specific or add userId.`,
      candidates: partialMatches.slice(0, 5).map((m) => `${displayLabel(m)} (@${m.username})`),
    };
  }

  return { ok: false, status: "member_not_found", message: `No synced member matches "${name}".` };
}

function resolveRole(
  entry: BulkRoleEntryInput,
  allowlistedRoles: GuildRoleCacheRow[],
  displayOnlyRoles: GuildRoleCacheRow[],
):
  | { ok: true; role: GuildRoleCacheRow }
  | { ok: false; status: "role_not_found" | "ambiguous_role" | "display_only_role" | "invalid_entry"; message: string; candidates?: string[] } {
  const roleId = entry.roleId?.trim() || "";
  const rawName = (entry.roleName?.trim() || entry.role?.trim() || "");

  if (!roleId && !rawName) {
    return { ok: false, status: "invalid_entry", message: "Missing roleId, roleName, or role." };
  }

  if (roleId) {
    const allowed = allowlistedRoles.find((r) => r.role_id === roleId);
    if (allowed) return { ok: true, role: allowed };
    const displayOnly = displayOnlyRoles.find((r) => r.role_id === roleId);
    if (displayOnly) {
      return {
        ok: false,
        status: "display_only_role",
        message: `"${displayOnly.name}" is display-only and cannot be assigned.`,
      };
    }
    return { ok: false, status: "role_not_found", message: `Role ID ${roleId} is not in APPROVED_ROLE_IDS.` };
  }

  const targetNorm = normalizeLoose(rawName);
  const compactTarget = targetNorm.replace(/\s+/g, "");

  // 1. Exact loose match against allowlisted roles.
  const exactAllowed = allowlistedRoles.filter((r) => normalizeLoose(r.name) === targetNorm);
  if (exactAllowed.length === 1) return { ok: true, role: exactAllowed[0] };
  if (exactAllowed.length > 1) {
    return {
      ok: false,
      status: "ambiguous_role",
      message: `Multiple roles match "${rawName}".`,
      candidates: exactAllowed.map((r) => r.name),
    };
  }

  // 2. Partial match against allowlisted roles.
  const partialAllowed = allowlistedRoles.filter((r) => {
    const norm = normalizeLoose(r.name);
    return norm.includes(targetNorm) || norm.replace(/\s+/g, "").includes(compactTarget);
  });
  if (partialAllowed.length === 1) return { ok: true, role: partialAllowed[0] };
  if (partialAllowed.length > 1) {
    return {
      ok: false,
      status: "ambiguous_role",
      message: `"${rawName}" matches ${partialAllowed.length} roles. Be more specific.`,
      candidates: partialAllowed.map((r) => r.name),
    };
  }

  // 3. Check display-only roles so staff get a clear reason instead of "not found".
  const matchedDisplayOnly = displayOnlyRoles.find((r) => {
    const norm = normalizeLoose(r.name);
    return norm === targetNorm || norm.includes(targetNorm) || norm.replace(/\s+/g, "").includes(compactTarget);
  });
  if (matchedDisplayOnly) {
    return {
      ok: false,
      status: "display_only_role",
      message: `"${matchedDisplayOnly.name}" is display-only (not assignable).`,
    };
  }

  return { ok: false, status: "role_not_found", message: `No allowlisted role matches "${rawName}".` };
}

export function resolveBulkRoleEntries(
  entries: BulkRoleEntryInput[],
  members: MatchableMember[],
  allowlistedRoles: GuildRoleCacheRow[],
  displayOnlyRoles: GuildRoleCacheRow[],
): BulkPreviewRow[] {
  const memberById = new Map(members.map((m) => [m.user_id, m]));
  const seenUserIds = new Set<string>();

  return entries.map((entry, index) => {
    const inputName = entry.name?.trim() || null;
    const inputUserId = entry.userId?.trim() || null;
    const inputRole = entry.roleId?.trim() || entry.roleName?.trim() || entry.role?.trim() || null;
    const reason = entry.reason?.trim() ? entry.reason.trim().slice(0, 500) : null;

    const base: BulkPreviewRow = {
      index,
      inputName,
      inputUserId,
      inputRole,
      reason,
      status: "invalid_entry",
      message: "",
      matchedUserId: null,
      matchedDisplayName: null,
      matchedUsername: null,
      currentRoleId: null,
      currentRoleName: null,
      targetRoleId: null,
      targetRoleName: null,
      applicationId: null,
    };

    const memberRes = resolveMember(entry, members, memberById);
    if (!memberRes.ok) {
      return {
        ...base,
        status: memberRes.status,
        message: memberRes.message,
        candidates: memberRes.candidates,
      };
    }

    const m = memberRes.member;
    base.matchedUserId = m.user_id;
    base.matchedDisplayName = displayLabel(m);
    base.matchedUsername = m.username;
    base.currentRoleId = m.highest_role_id;
    base.currentRoleName = m.highest_role_name;
    base.applicationId = m.application_id;

    if (seenUserIds.has(m.user_id)) {
      return {
        ...base,
        status: "duplicate_user",
        message: `Duplicate entry for ${displayLabel(m)} in the same batch.`,
      };
    }

    const roleRes = resolveRole(entry, allowlistedRoles, displayOnlyRoles);
    if (!roleRes.ok) {
      return {
        ...base,
        status: roleRes.status,
        message: roleRes.message,
        candidates: roleRes.candidates,
      };
    }

    const role = roleRes.role;
    base.targetRoleId = role.role_id;
    base.targetRoleName = role.name;

    if (m.highest_role_id === role.role_id) {
      seenUserIds.add(m.user_id);
      return {
        ...base,
        status: "already_at_role",
        message: `Already holds ${role.name}.`,
      };
    }

    seenUserIds.add(m.user_id);
    return {
      ...base,
      status: "ready",
      message: m.highest_role_name ? `${m.highest_role_name} → ${role.name}` : `Assign ${role.name}`,
    };
  });
}
