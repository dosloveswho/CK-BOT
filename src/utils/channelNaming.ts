import { sanitizeChannelNameFragment } from "./sanitize";

export function buildApplicationChannelName(username: string): string {
  return `application-${sanitizeChannelNameFragment(username)}`.slice(0, 100);
}

export function buildClosedChannelName(username: string): string {
  return `closed-${sanitizeChannelNameFragment(username)}`.slice(0, 100);
}
