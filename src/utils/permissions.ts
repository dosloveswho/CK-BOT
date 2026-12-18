import { Guild, GuildMember } from "discord.js";
import { config } from "../config";
import { TicketRow } from "../types";

export interface PermissionCheckResult {
  allowed: boolean;
  reason?: string;
}

/**
 * Centralized, server-side permission validation. Every ticket-management
 * interaction (buttons, slash commands) MUST call this instead of relying on
 * which buttons are shown, whether buttons are disabled, or the user's other
 * Discord permissions (Administrator, Manage Channels, etc. never bypass this).
 */
export class PermissionHandler {
  /** Re-fetches the member fresh from the guild so role changes are always honored. */
  static async fetchFreshMember(guild: Guild, userId: string): Promise<GuildMember | null> {
    try {
      return await guild.members.fetch({ user: userId, force: true });
    } catch {
      return null;
    }
  }

  /**
   * True if the member holds VERIFIED_ROLE_ID or, when configured, the
   * optional second staff role (STAFF_ROLE_ID_2). Either role is sufficient
   * to be treated as staff for ticket/application management.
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
   * action on the given ticket. Encodes every rule from the spec:
   *   - must currently hold the exact VERIFIED_ROLE_ID
   *   - must NOT be the ticket's applicant, regardless of any other role/permission they hold
   *   - ticket must exist
   *   - (optionally) ticket must currently be OPEN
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
      return { allowed: false, reason: "This ticket is already closed." };
    }

    if (actingUserId === ticket.applicant_id) {
      return { allowed: false, reason: "You cannot manage your own application ticket." };
    }

    const member = await this.fetchFreshMember(guild, actingUserId);
    if (!member) {
      return { allowed: false, reason: "Could not verify your membership in this server." };
    }

    if (!this.hasVerifiedRole(member)) {
      return { allowed: false, reason: "You do not have the required verified role to perform this action." };
    }

    return { allowed: true };
  }

  /** Used only to confirm the person clicking "Agree/Decline/Submit" is the ticket's own applicant. */
  static isTicketOwner(actingUserId: string, ticket: TicketRow | null): boolean {
    return !!ticket && ticket.applicant_id === actingUserId;
  }
}
