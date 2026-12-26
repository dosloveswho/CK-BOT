export const DISCORD_CUSTOM_ID_MAX_LENGTH = 100;
export const SNOWFLAKE_RE = /^\d{17,20}$/;
export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const CustomIds = {
  applyButton: "faction:apply",
  preAgreeButton: "faction:pre_agree",
  preDeclineButton: "faction:pre_decline",
  agreeButton: "faction:agree",
  declineButton: "faction:decline",
  personalInfoModal: "faction:modal:personal",
  continueToStep2Button: "faction:continue_step2",
  resumeStep2Button: "faction:resume_step2",
  membershipInfoModal: "faction:modal:membership",
  approveButton: "faction:approve",
  approveRoleSelect: "faction:approve:roleselect",
  rejectButton: "faction:reject",
  rejectModal: "faction:modal:reject",
  ckButton: "faction:ck",
  ckModal: "faction:modal:ck",
  closeButton: "faction:close",
  closeConfirmButton: "faction:close:confirm",
  closeCancelButton: "faction:close:cancel",
  closeAllConfirmButton: "faction:close_all:confirm",
  closeAllCancelButton: "faction:close_all:cancel",
} as const;

export const CLOSE_CANCEL_BUTTON = CustomIds.closeCancelButton;
export const RESUME_STEP2_BUTTON = CustomIds.resumeStep2Button;

export const MODAL_FIELDS = {
  characterName: "characterName",
  /** @deprecated Removed from Modal 1; use interaction.user.username instead. */
  discordUsername: "discordUsername",
  characterAge: "characterAge",
  oocAge: "oocAge",
  factionExperience: "factionExperience",
  applicationReason: "applicationReason",
  recruiter: "recruiter",
  serverExperience: "serverExperience",
  characterSuitability: "characterSuitability",
  signature: "signature",
  rejectionReason: "rejectionReason",
  ckReason: "ckReason",
} as const;

export interface BoundComponentContext {
  applicationId: string;
  messageId: string;
}

function buildBoundCustomId(prefix: string, applicationId: string, messageId: string): string {
  if (!UUID_RE.test(applicationId)) {
    throw new Error(`Invalid applicationId UUID for customId prefix "${prefix}"`);
  }
  if (!SNOWFLAKE_RE.test(messageId)) {
    throw new Error(`Invalid messageId snowflake for customId prefix "${prefix}"`);
  }
  const built = `${prefix}:${applicationId}:${messageId}`;
  if (built.length > DISCORD_CUSTOM_ID_MAX_LENGTH) {
    throw new Error(`Generated customId exceeds Discord's ${DISCORD_CUSTOM_ID_MAX_LENGTH}-character limit`);
  }
  return built;
}

function parseBoundCustomId(prefix: string, customId: string): BoundComponentContext | null {
  const expectedPrefix = `${prefix}:`;
  if (!customId.startsWith(expectedPrefix)) return null;
  const parts = customId.slice(expectedPrefix.length).split(":");
  if (parts.length !== 2) return null;
  const [applicationId, messageId] = parts;
  if (!UUID_RE.test(applicationId) || !SNOWFLAKE_RE.test(messageId)) return null;
  return { applicationId, messageId };
}

export function buildApproveRoleSelectId(applicationId: string, messageId: string): string {
  return buildBoundCustomId(CustomIds.approveRoleSelect, applicationId, messageId);
}

export function parseApproveRoleSelectId(customId: string): BoundComponentContext | null {
  return parseBoundCustomId(CustomIds.approveRoleSelect, customId);
}

export function buildRejectModalId(applicationId: string, messageId: string): string {
  return buildBoundCustomId(CustomIds.rejectModal, applicationId, messageId);
}

export function parseRejectModalId(customId: string): BoundComponentContext | null {
  return parseBoundCustomId(CustomIds.rejectModal, customId);
}

export function buildCkModalId(applicationId: string, messageId: string): string {
  return buildBoundCustomId(CustomIds.ckModal, applicationId, messageId);
}

export function parseCkModalId(customId: string): BoundComponentContext | null {
  return parseBoundCustomId(CustomIds.ckModal, customId);
}

export type CloseAllScope = "decided" | "all";

export function buildCloseAllConfirmId(scope: CloseAllScope): string {
  return `${CustomIds.closeAllConfirmButton}:${scope}`;
}

export function parseCloseAllConfirmId(customId: string): CloseAllScope | null {
  const prefix = `${CustomIds.closeAllConfirmButton}:`;
  if (!customId.startsWith(prefix)) return null;
  const scope = customId.slice(prefix.length);
  if (scope === "decided" || scope === "all") return scope;
  return null;
}
