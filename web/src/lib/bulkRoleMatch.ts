import type { DivisionConfig, GuildRoleCacheRow } from "./types";

export interface MatchableMember {
  user_id: string;
  username: string;
  global_name: string | null;
  nickname: string | null;
  highest_role_id: string | null;
  highest_role_name: string | null;
  division?: string | null;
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
  division?: string | null;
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
  | "division_not_found"
  | "ambiguous_division"
  | "duplicate_user"
  | "invalid_entry";

export interface BulkPreviewRow {
  index: number;
  inputName: string | null;
  inputUserId: string | null;
  inputRole: string | null;
  inputDivision: string | null;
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
  currentDivision: string | null;
  targetDivision: string | null;
  targetDivisionRoleId: string | null;
  roleChanged: boolean;
  divisionChanged: boolean;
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

function resolveDivision(
  rawDivision: string | null | undefined,
  divisions: DivisionConfig[],
):
  | { ok: true; provided: false; division: null; discordRoleId: null }
  | { ok: true; provided: true; division: string | null; discordRoleId: string | null }
  | { ok: false; status: "division_not_found" | "ambiguous_division"; message: string; candidates?: string[] } {
  if (rawDivision === undefined || rawDivision === null) {
    return { ok: true, provided: false, division: null, discordRoleId: null };
  }
  const trimmed = rawDivision.trim();
  if (!trimmed) {
    return { ok: true, provided: false, division: null, discordRoleId: null };
  }
  const norm = normalizeLoose(trimmed);
  if (norm === "none" || norm === "clear" || norm === "unassigned") {
    return { ok: true, provided: true, division: null, discordRoleId: null };
  }
  if (divisions.length === 0) {
    return {
      ok: false,
      status: "division_not_found",
      message: "No divisions are configured in Staff → Settings.",
    };
  }

  const exactMatches = divisions.filter(
    (d) => normalizeLoose(d.id) === norm || normalizeLoose(d.name) === norm,
  );
  if (exactMatches.length === 1) {
    const d = exactMatches[0];
    return { ok: true, provided: true, division: d.name, discordRoleId: d.discordRoleId || null };
  }
  if (exactMatches.length > 1) {
    return {
      ok: false,
      status: "ambiguous_division",
      message: `Multiple divisions match "${trimmed}".`,
      candidates: exactMatches.map((d) => d.name),
    };
  }

  const compact = norm.replace(/\s+/g, "");
  const partialMatches = divisions.filter((d) => {
    const dn = normalizeLoose(d.name);
    const di = normalizeLoose(d.id);
    return (
      dn.includes(norm) ||
      dn.replace(/\s+/g, "").includes(compact) ||
      di.includes(norm)
    );
  });
  if (partialMatches.length === 1) {
    const d = partialMatches[0];
    return { ok: true, provided: true, division: d.name, discordRoleId: d.discordRoleId || null };
  }
  if (partialMatches.length > 1) {
    return {
      ok: false,
      status: "ambiguous_division",
      message: `"${trimmed}" matches ${partialMatches.length} divisions. Be more specific.`,
      candidates: partialMatches.map((d) => d.name),
    };
  }

  return {
    ok: false,
    status: "division_not_found",
    message: `No configured division matches "${trimmed}".`,
  };
}

export function resolveBulkRoleEntries(
  entries: BulkRoleEntryInput[],
  members: MatchableMember[],
  allowlistedRoles: GuildRoleCacheRow[],
  displayOnlyRoles: GuildRoleCacheRow[],
  divisions: DivisionConfig[] = [],
): BulkPreviewRow[] {
  const memberById = new Map(members.map((m) => [m.user_id, m]));
  const seenUserIds = new Set<string>();

  return entries.map((entry, index) => {
    const inputName = entry.name?.trim() || null;
    const inputUserId = entry.userId?.trim() || null;
    const inputRole = entry.roleId?.trim() || entry.roleName?.trim() || entry.role?.trim() || null;
    const inputDivision = entry.division?.trim() || null;
    const reason = entry.reason?.trim() ? entry.reason.trim().slice(0, 500) : null;

    const base: BulkPreviewRow = {
      index,
      inputName,
      inputUserId,
      inputRole,
      inputDivision,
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
      currentDivision: null,
      targetDivision: null,
      targetDivisionRoleId: null,
      roleChanged: false,
      divisionChanged: false,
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
    base.currentDivision = m.division ?? null;
    base.applicationId = m.application_id;

    if (seenUserIds.has(m.user_id)) {
      return {
        ...base,
        status: "duplicate_user",
        message: `Duplicate entry for ${displayLabel(m)} in the same batch.`,
      };
    }

    const hasRoleInput = Boolean(entry.roleId?.trim() || entry.roleName?.trim() || entry.role?.trim());
    const divRes = resolveDivision(entry.division, divisions);
    if (!divRes.ok) {
      return {
        ...base,
        status: divRes.status,
        message: divRes.message,
        candidates: divRes.candidates,
      };
    }

    if (!hasRoleInput && !divRes.provided) {
      return {
        ...base,
        status: "invalid_entry",
        message: "Missing role (role/roleName/roleId) or division.",
      };
    }

    let roleChanged = false;
    if (hasRoleInput) {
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
      roleChanged = m.highest_role_id !== role.role_id;
    }

    let divisionChanged = false;
    if (divRes.provided) {
      base.targetDivision = divRes.division;
      base.targetDivisionRoleId = divRes.discordRoleId;
      divisionChanged = (m.division ?? null) !== divRes.division;
    }

    base.roleChanged = roleChanged;
    base.divisionChanged = divisionChanged;
    seenUserIds.add(m.user_id);

    if (!roleChanged && !divisionChanged) {
      const parts: string[] = [];
      if (hasRoleInput && base.targetRoleName) parts.push(`role ${base.targetRoleName}`);
      if (divRes.provided) parts.push(`division ${base.targetDivision ?? "None"}`);
      return {
        ...base,
        status: "already_at_role",
        message: parts.length > 0 ? `Already at ${parts.join(" · ")}.` : "No change needed.",
      };
    }

    const changeParts: string[] = [];
    if (roleChanged && base.targetRoleName) {
      changeParts.push(
        m.highest_role_name ? `${m.highest_role_name} → ${base.targetRoleName}` : `Assign ${base.targetRoleName}`,
      );
    }
    if (divisionChanged) {
      changeParts.push(
        `Div: ${m.division || "None"} → ${base.targetDivision || "None"}`,
      );
    }

    return {
      ...base,
      status: "ready",
      message: changeParts.join(" · "),
    };
  });
}
