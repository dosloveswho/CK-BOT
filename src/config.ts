import "dotenv/config";
import { z } from "zod";

const envSchema = z.object({
  DISCORD_TOKEN: z.string().min(1, "DISCORD_TOKEN is required"),
  DISCORD_CLIENT_ID: z.string().min(1, "DISCORD_CLIENT_ID is required"),
  DISCORD_GUILD_ID: z.string().min(1, "DISCORD_GUILD_ID is required"),
  VERIFIED_ROLE_ID: z.string().min(1, "VERIFIED_ROLE_ID is required"),
  // Optional second role that is also treated as staff for ticket/application
  // management (see PermissionHandler.hasVerifiedRole). Leave unset if you
  // only need one staff role.
  STAFF_ROLE_ID_2: z.string().min(1).optional(),
  TICKET_CATEGORY_ID: z.string().min(1, "TICKET_CATEGORY_ID is required"),
  APPLICATION_LOG_CHANNEL_ID: z.string().min(1, "APPLICATION_LOG_CHANNEL_ID is required"),
  SUPABASE_URL: z.string().url("SUPABASE_URL must be a valid URL"),
  SUPABASE_SERVICE_ROLE_KEY: z.string().min(1, "SUPABASE_SERVICE_ROLE_KEY is required"),
  AGREEMENT_VERSION: z.string().default("v1.0"),
});

const parsed = envSchema.safeParse(process.env);

if (!parsed.success) {
  // eslint-disable-next-line no-console
  console.error("Invalid environment configuration:");
  for (const issue of parsed.error.issues) {
    console.error(`  - ${issue.path.join(".")}: ${issue.message}`);
  }
  process.exit(1);
}

export const config = parsed.data;
