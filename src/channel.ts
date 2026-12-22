import type { ApprovalRequest } from "./engine-contract.js";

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
  /** Áudio recebido no canal, para transcrição via Engine quando configurada. */
  audio?: { bytes: Uint8Array; mimeType: string; name?: string };
}
export interface ChannelApproval extends ChannelIdentity {
  turnId: string;
  bindingDigest: string;
  approved: boolean;
}
export interface ChannelAdapter {
  send(identity: ChannelIdentity, text: string, deliveryId?: string): Promise<void>;
  /** Optional transient preview. The final response is delivered through send. */
  preview?(identity: ChannelIdentity, turnId: string, delta: string): Promise<void>;
  requestApproval(identity: ChannelIdentity, turnId: string, request: ApprovalRequest, argumentsValue: unknown): Promise<void>;
}
export function sessionKey(identity: ChannelIdentity): string {
  const parts = [identity.operator, identity.channel, identity.user, identity.thread];
  if (parts.some((p) => !p.trim() || p.length > 512)) throw new Error("Identidade de canal inválida");
  return JSON.stringify(parts);
}
