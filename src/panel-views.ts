import type { m } from "./paraglide/messages.js";
import { panelIcon } from "./panel-icons.js";

type MessageKey = keyof typeof m;
type IconName = Parameters<typeof panelIcon>[0];

interface PanelView {
  id: string;
  title: MessageKey;
  description: MessageKey;
  group: MessageKey;
  mobileGroup: MessageKey;
  icon: IconName;
  permission: "panel-session";
  capability: string;
  primary?: boolean;
}

export const PANEL_VIEWS: readonly PanelView[] = [
  { id: "overview", title: "overview", description: "overview_desc", group: "monitoring", mobileGroup: "monitoring", icon: "LayoutGrid", permission: "panel-session", capability: "status", primary: true },
  { id: "generalPage", title: "general", description: "general_desc", group: "preferences", mobileGroup: "preferences", icon: "Settings2", permission: "panel-session", capability: "preferences" },
  { id: "persona", title: "persona", description: "persona_desc", group: "preferences", mobileGroup: "preferences", icon: "UserRound", permission: "panel-session", capability: "persona" },
  { id: "integrationsPage", title: "integrations", description: "integrations_desc", group: "integrations", mobileGroup: "integrations", icon: "Link2", permission: "panel-session", capability: "integrations", primary: true },
  { id: "provider", title: "ai_decision_models", description: "models_desc", group: "integrations", mobileGroup: "integrations", icon: "Box", permission: "panel-session", capability: "models" },
  { id: "repositoriesPage", title: "repositories", description: "repositories_desc", group: "integrations", mobileGroup: "integrations", icon: "Folder", permission: "panel-session", capability: "repositories" },
  { id: "userPage", title: "users", description: "user_desc", group: "administration", mobileGroup: "administration", icon: "UserRound", permission: "panel-session", capability: "user" },
  { id: "accountPage", title: "account", description: "account_desc", group: "administration", mobileGroup: "administration", icon: "UserRound", permission: "panel-session", capability: "account" },
  { id: "policy", title: "tools", description: "policy_desc", group: "administration", mobileGroup: "administration", icon: "ShieldCheck", permission: "panel-session", capability: "policy" },
];
