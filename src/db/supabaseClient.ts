import { createClient } from "@supabase/supabase-js";
import { config } from "../config";

// Service-role key is required: the bot is a trusted backend service and
// needs to bypass row-level security to manage applications/tickets.
export const supabase = createClient(config.SUPABASE_URL, config.SUPABASE_SERVICE_ROLE_KEY, {
  auth: {
    persistSession: false,
    autoRefreshToken: false,
  },
});
