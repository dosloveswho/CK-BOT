import { Interaction } from "discord.js";
import { CustomIds } from "../customIds";
import { handleApplyButton } from "../interactions/applyButton";
import { handleAgreeButton, handleDeclineButton } from "../interactions/agreementButtons";
import { handlePersonalInfoModal, handleMembershipInfoModal, handleContinueToStep2Button } from "../interactions/applicationModals";
import { handleApproveButton, handleApproveRoleSelect, openRejectModal, openCkModal } from "../interactions/managementButtons";
import { handleRejectModal } from "../interactions/rejectModal";
import { handleCkModal } from "../interactions/ckModal";
import { handleCloseButton, handleCloseConfirmButton, handleCloseCancelButton } from "../interactions/closeTicket";
import * as setupTicket from "../commands/setupTicket";
import * as closeTicketCommand from "../commands/closeTicket";
import * as resendCommand from "../commands/resend";
import { logError } from "../utils/logger";

export async function routeInteraction(interaction: Interaction): Promise<void> {
  try {
    if (interaction.isChatInputCommand()) {
      if (interaction.commandName === "setup_ticket") {
        await setupTicket.execute(interaction);
      } else if (interaction.commandName === "close") {
        await closeTicketCommand.execute(interaction);
      } else if (interaction.commandName === "resend") {
        await resendCommand.execute(interaction);
      }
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
        case CustomIds.approveButton:
          return void (await handleApproveButton(interaction));
        case CustomIds.rejectButton:
          return void (await openRejectModal(interaction));
        case CustomIds.ckButton:
          return void (await openCkModal(interaction));
        case CustomIds.closeButton:
          return void (await handleCloseButton(interaction));
        case CustomIds.closeConfirmButton:
          return void (await handleCloseConfirmButton(interaction));
        case CustomIds.closeCancelButton:
          return void (await handleCloseCancelButton(interaction));
        default:
          return;
      }
    }

    if (interaction.isRoleSelectMenu()) {
      if (interaction.customId.startsWith(`${CustomIds.approveRoleSelect}:`)) {
        return void (await handleApproveRoleSelect(interaction));
      }
      return;
    }

    if (interaction.isModalSubmit()) {
      switch (interaction.customId) {
        case CustomIds.personalInfoModal:
          return void (await handlePersonalInfoModal(interaction));
        case CustomIds.membershipInfoModal:
          return void (await handleMembershipInfoModal(interaction));
        case CustomIds.rejectModal:
          return void (await handleRejectModal(interaction));
        case CustomIds.ckModal:
          return void (await handleCkModal(interaction));
        default:
          return;
      }
    }
  } catch (err) {
    logError(`Unhandled error routing interaction (customId/command may vary)`, err);
    if (interaction.isRepliable() && !interaction.replied && !interaction.deferred) {
      await interaction
        .reply({ content: "Something went wrong processing that action. Please try again or contact staff.", ephemeral: true })
        .catch(() => undefined);
    }
  }
}
