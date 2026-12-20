import type { ApprovalRequest } from "@vectora/engine";

/** Identity is supplied by the authenticated channel adapter. */
export interface ChannelIdentity {
  channel: string;
  operator: string;
  user: string;
  thread: string;
}
export interface ChannelMessage extends ChannelIdentity {
  id: string;
  text: string;
}
export interface ChannelApproval extends ChannelIdentity {
  turnId: string;
  bindingDigest: string;
  approved: boolean;
}
export interface ChannelAdapter {
  send(identity: ChannelIdentity, text: string): Promise<void>;
  requestApproval(identity: ChannelIdentity, turnId: string, request: ApprovalRequest, argumentsValue: unknown): Promise<void>;
}
export function sessionKey(identity: ChannelIdentity): string {
  const parts = [identity.operator, identity.channel, identity.user, identity.thread];
  if (parts.some((p) => !p.trim() || p.length > 512)) throw new Error("Identidade de canal inválida");
  return JSON.stringify(parts);
}
