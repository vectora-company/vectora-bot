import type { ApprovalRequest } from "./engine-contract.js";
import type { ChannelAdapter, ChannelIdentity } from "./channel.js";

/** Reference adapter for embedding and testing. Identity must be authenticated by the caller. */
export class MemoryChannel implements ChannelAdapter {
  readonly messages: { identity: ChannelIdentity; text: string }[] = [];
  readonly approvals: { identity: ChannelIdentity; turnId: string; request: ApprovalRequest; arguments: unknown }[] = [];
  async send(identity: ChannelIdentity, text: string) { this.messages.push({ identity, text }); }
  async requestApproval(identity: ChannelIdentity, turnId: string, request: ApprovalRequest, args: unknown) {
    this.approvals.push({ identity, turnId, request, arguments: args });
  }
}
