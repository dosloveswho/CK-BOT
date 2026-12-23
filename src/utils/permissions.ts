import { Guild, GuildMember, PermissionFlagsBits, Role } from "discord.js";
import { config } from "../config";
import { TicketRow } from "../types";
import { logDebug, logWarn } from "./logger";

export type PermissionCheckResult =
  | { allowed: true; member: GuildMember }
  | { allowed: false; reason: string };

export type RoleValidationResult =
  | { allowed: true; role: Role }
  | { allowed: false; reason: string };

type FetchMemberResult =
  | { status: "found"; member: GuildMember }
  | { status: "not_found" }
  | { status: "error" };

const DISCORD_UNKNOWN_MEMBER_CODE = 10007;

function extractErrorCode(err: unknown): unknown {
  if (typeof err === "object" && err !== null && "code" in err) {
    return (err as { code?: unknown }).code;
  }
  return undefined;
}

/**
 * Validates that a selected role may be granted by `actingMember` via `botMember`
 * during application approval. Fails closed when `allowlist` is empty.
 */
export async function validateApprovalRole(
  guild: Guild,
  actingMember: GuildMember,
  botMember: GuildMember,
  roleId: string,
  allowlist: string[],
): Promise<RoleValidationResult> {
  if (!Array.isArray(allowlist) || allowlist.length === 0) {
    return {
      allowed: false,
      reason: "Approval roles are not configured. An administrator must set APPROVED_ROLE_IDS before applications can be approved.",
    };
  }

  if (!allowlist.includes(roleId)) {
    return { allowed: false, reason: "That role is not in the approved faction role allowlist." };
  }

  const role = guild.roles.cache.get(roleId) ?? (await guild.roles.fetch(roleId).catch(() => null));
  if (!role) {
    return { allowed: false, reason: "That role could not be found in this server." };
  }

  if (role.id === guild.id) {
    return { allowed: false, reason: "The @everyone role cannot be granted upon approval." };
  }

  if (role.managed) {
    return { allowed: false, reason: "Managed or integration roles cannot be granted upon approval." };
  }

  if (!botMember.permissions.has(PermissionFlagsBits.ManageRoles)) {
    return { allowed: false, reason: "I am missing the Manage Roles permission required to assign roles." };
  }

  if (!role.editable || role.position >= botMember.roles.highest.position) {
    return { allowed: false, reason: "I cannot assign that role because it is equal to or above my highest role." };
  }

  if (role.position >= actingMember.roles.highest.position) {
    return { allowed: false, reason: "You cannot assign a role that is equal to or above your highest role." };
  }

  return { allowed: true, role };
}

/**
 * Centralized, server-side permission validation. Every ticket-management
 * interaction (buttons, slash commands, modals) MUST call this instead of
 * relying on which buttons are shown, whether buttons are disabled, or the
 * user's other Discord permissions (Administrator, Manage Channels, etc. never
 * bypass this check).
 */
export class PermissionHandler {
  private static async fetchFreshMemberDetailed(guild: Guild, userId: string): Promise<FetchMemberResult> {
    try {
      const member = await guild.members.fetch({ user: userId, force: true });
      return { status: "found", member };
    } catch (err) {
      const code = extractErrorCode(err);
      if (code === DISCORD_UNKNOWN_MEMBER_CODE) {
        logDebug("Member not found in guild during permission check", { guildId: guild.id, userId, code });
        return { status: "not_found" };
      }
      logWarn("Transient error fetching guild member during permission check", {
        guildId: guild.id,
        userId,
        code: code ?? "unknown",
        message: err instanceof Error ? err.message : String(err),
      });
      return { status: "error" };
    }
  }

  /** Re-fetches the member fresh from the guild so role changes are always honored. */
  static async fetchFreshMember(guild: Guild, userId: string): Promise<GuildMember | null> {
    const result = await this.fetchFreshMemberDetailed(guild, userId);
    return result.status === "found" ? result.member : null;
  }

  /**
   * True if the member holds VERIFIED_ROLE_ID or, when configured, the
   * optional second staff role (STAFF_ROLE_ID_2). Either role grants equal
   * staff access for ticket/application management.
   */
  static hasVerifiedRole(member: GuildMember): boolean {
    if (member.roles.cache.has(config.VERIFIED_ROLE_ID)) {
      return true;
    }
    if (config.STAFF_ROLE_ID_2 && member.roles.cache.has(config.STAFF_ROLE_ID_2)) {
      return true;
    }
    return false;
  }

  /**
   * Validates that `actingUserId` may perform a staff-only ticket/application
   * action on the given ticket:
   *   - ticket must exist
   *   - (optionally) ticket must currently be OPEN
   *   - acting user must NOT be the ticket's applicant
   *   - acting user must currently hold VERIFIED_ROLE_ID or STAFF_ROLE_ID_2
   *
   * On success, returns the freshly fetched `member` so callers can enforce
   * downstream checks (such as role hierarchy) without a second REST fetch.
   */
  static async validateStaffAction(
    guild: Guild,
    actingUserId: string,
    ticket: TicketRow | null,
    options: { requireOpenTicket?: boolean } = {},
  ): Promise<PermissionCheckResult> {
    if (!ticket) {
      return { allowed: false, reason: "This channel is not a recognized application ticket." };
    }

    if (options.requireOpenTicket !== false && ticket.status !== "OPEN") {
      return { allowed: false, reason: "This ticket is no longer open." };
    }

    if (actingUserId === ticket.applicant_id) {
      return { allowed: false, reason: "You cannot manage your own application ticket." };
    }

    const fetchResult = await this.fetchFreshMemberDetailed(guild, actingUserId);
    if (fetchResult.status === "error") {
      return { allowed: false, reason: "Could not verify your server roles due to a temporary Discord error. Please try again." };
    }
    if (fetchResult.status === "not_found") {
      return { allowed: false, reason: "Could not verify your membership in this server." };
    }

    if (!this.hasVerifiedRole(fetchResult.member)) {
      return { allowed: false, reason: "You do not have a required staff role (VERIFIED_ROLE_ID or STAFF_ROLE_ID_2) to perform this action." };
    }

    return { allowed: true, member: fetchResult.member };
  }

  /** Used only to confirm the person interacting with applicant controls is the ticket's owner. */
  static isTicketOwner(actingUserId: string, ticket: TicketRow | null): boolean {
    return !!ticket && ticket.applicant_id === actingUserId;
  }
}
