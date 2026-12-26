import { Interaction, InteractionType, MessageFlags } from "discord.js";
import { config } from "../config";
import {
  CustomIds,
  parseApproveRoleSelectId,
  parseCkModalId,
  parseCloseAllConfirmId,
  parseRejectModalId,
} from "../customIds";
import { commandsByName } from "../commands/registry";
import { handleApplyButton } from "../interactions/applyButton";
import { handleAgreeButton, handleDeclineButton } from "../interactions/agreementButtons";
import {
  handleContinueToStep2Button,
  handleMembershipInfoModal,
  handlePersonalInfoModal,
  handleResumeStep2Button,
} from "../interactions/applicationModals";
import {
  handleApproveButton,
  handleApproveRoleSelect,
  openCkModal,
  openRejectModal,
} from "../interactions/managementButtons";
import { handleRejectModal } from "../interactions/rejectModal";
import { handleCkModal } from "../interactions/ckModal";
import {
  handleCloseAllCancelButton,
  handleCloseAllConfirmButton,
  handleCloseCancelButton,
  handleCloseConfirmButton,
  handleCloseTicketButton,
} from "../interactions/closeTicket";
import { logError, logWarn, LogMeta } from "../utils/logger";

function extractInteractionMeta(interaction: Interaction): LogMeta {
  const meta: LogMeta = {
    correlationId: interaction.id,
    type: InteractionType[interaction.type] ?? String(interaction.type),
    userId: interaction.user.id,
    guildId: interaction.guildId ?? null,
    channelId: interaction.channelId ?? null,
  };
  if (interaction.isChatInputCommand() || interaction.isAutocomplete()) {
    meta.commandName = interaction.commandName;
  } else if (interaction.isMessageComponent() || interaction.isModalSubmit()) {
    meta.customId = interaction.customId;
  }
  return meta;
}

async function replyError(interaction: Interaction, message: string): Promise<void> {
  if (!interaction.isRepliable()) return;

  try {
    if (interaction.deferred && !interaction.replied && (interaction.isChatInputCommand() || interaction.isModalSubmit())) {
      await interaction.editReply({ content: message }).catch(async () => {
        await interaction.followUp({ content: message, flags: MessageFlags.Ephemeral });
      });
      return;
    }

    if (interaction.deferred || interaction.replied) {
      await interaction.followUp({ content: message, flags: MessageFlags.Ephemeral });
      return;
    }

    await interaction.reply({ content: message, flags: MessageFlags.Ephemeral });
  } catch (replyErr) {
    logWarn("Failed to send error response for interaction", {
      ...extractInteractionMeta(interaction),
      replyError: replyErr instanceof Error ? replyErr.message : String(replyErr),
    });
  }
}

export async function routeInteraction(interaction: Interaction): Promise<void> {
  const meta = extractInteractionMeta(interaction);

  // Single-guild lock: reject DMs and unexpected guilds before touching DB or handlers.
  if (interaction.guildId !== config.DISCORD_GUILD_ID) {
    logWarn("Rejected interaction from unauthorized guild or DM", meta);
    await replyError(interaction, "This bot is only configured for its home server.");
    return;
  }

  try {
    if (interaction.isChatInputCommand()) {
      const command = commandsByName.get(interaction.commandName);
      if (!command) {
        logWarn("Unknown slash command received", meta);
        await replyError(interaction, "This command is no longer available.");
        return;
      }
      await command.execute(interaction);
      return;
    }

    if (interaction.isButton()) {
      switch (interaction.customId) {
        case CustomIds.applyButton:
          return void (await handleApplyButton(interaction));
        case CustomIds.agreeButton:
          return void (await handleAgreeButton(interaction));
        case CustomIds.declineButton:
          return void (await handleDeclineButton(interaction));
        case CustomIds.continueToStep2Button:
          return void (await handleContinueToStep2Button(interaction));
        case CustomIds.resumeStep2Button:
          return void (await handleResumeStep2Button(interaction));
        case CustomIds.approveButton:
          return void (await handleApproveButton(interaction));
        case CustomIds.rejectButton:
          return void (await openRejectModal(interaction));
        case CustomIds.ckButton:
          return void (await openCkModal(interaction));
        case CustomIds.closeButton:
          return void (await handleCloseTicketButton(interaction));
        case CustomIds.closeConfirmButton:
          return void (await handleCloseConfirmButton(interaction));
        case CustomIds.closeCancelButton:
          return void (await handleCloseCancelButton(interaction));
        case CustomIds.closeAllCancelButton:
          return void (await handleCloseAllCancelButton(interaction));
        default:
          if (interaction.customId.startsWith(`${CustomIds.closeAllConfirmButton}:`)) {
            const parsedScope = parseCloseAllConfirmId(interaction.customId);
            if (!parsedScope) {
              logWarn("Malformed closeAllConfirmButton customId received", meta);
              await replyError(interaction, "This bulk-close confirmation is outdated or invalid. Please run `/close_all` again.");
              return;
            }
            return void (await handleCloseAllConfirmButton(interaction, parsedScope));
          }
          logWarn("Unknown button customId received", meta);
          await replyError(interaction, "This button is outdated or no longer supported. Please run `/resend` or contact staff.");
          return;
      }
    }

    if (interaction.isRoleSelectMenu()) {
      if (interaction.customId === CustomIds.approveRoleSelect || interaction.customId.startsWith(`${CustomIds.approveRoleSelect}:`)) {
        const parsed = parseApproveRoleSelectId(interaction.customId);
        if (!parsed) {
          logWarn("Malformed approveRoleSelect customId received", meta);
          await replyError(interaction, "This approval menu is outdated or invalid. Please click **Approve Application** again.");
          return;
        }
        return void (await handleApproveRoleSelect(interaction));
      }

      logWarn("Unknown role select customId received", meta);
      await replyError(interaction, "This selection menu is outdated or no longer supported.");
      return;
    }

    if (interaction.isModalSubmit()) {
      if (interaction.customId === CustomIds.personalInfoModal) {
        return void (await handlePersonalInfoModal(interaction));
      }
      if (interaction.customId === CustomIds.membershipInfoModal) {
        return void (await handleMembershipInfoModal(interaction));
      }
      if (interaction.customId === CustomIds.rejectModal || interaction.customId.startsWith(`${CustomIds.rejectModal}:`)) {
        const parsed = parseRejectModalId(interaction.customId);
        if (!parsed) {
          logWarn("Malformed rejectModal customId received", meta);
          await replyError(interaction, "This rejection form is outdated or invalid. Please click **Reject Application** again.");
          return;
        }
        return void (await handleRejectModal(interaction));
      }
      if (interaction.customId === CustomIds.ckModal || interaction.customId.startsWith(`${CustomIds.ckModal}:`)) {
        const parsed = parseCkModalId(interaction.customId);
        if (!parsed) {
          logWarn("Malformed ckModal customId received", meta);
          await replyError(interaction, "This CK form is outdated or invalid. Please click **CK Member** again.");
          return;
        }
        return void (await handleCkModal(interaction));
      }

      logWarn("Unknown modal customId received", meta);
      await replyError(interaction, "This form is outdated or no longer supported.");
      return;
    }
  } catch (err) {
    logError("Unhandled error routing interaction", err, meta);
    await replyError(interaction, "Something went wrong processing that action. Please try again or contact staff.");
  }
}
