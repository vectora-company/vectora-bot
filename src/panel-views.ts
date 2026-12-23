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
  { id: "generalPage", title: "general", description: "general_desc", group: "preferences", mobileGroup: "panel_area", icon: "Settings2", permission: "panel-session", capability: "preferences" },
  { id: "userPage", title: "user", description: "user_desc", group: "preferences", mobileGroup: "account", icon: "UserRound", permission: "panel-session", capability: "user" },
  { id: "accountPage", title: "account", description: "account_desc", group: "settings", mobileGroup: "account", icon: "UserRound", permission: "panel-session", capability: "account" },
  { id: "persona", title: "persona", description: "persona_desc", group: "settings", mobileGroup: "settings", icon: "UserRound", permission: "panel-session", capability: "persona" },
  { id: "provider", title: "models", description: "models_desc", group: "settings", mobileGroup: "settings", icon: "Box", permission: "panel-session", capability: "models" },
  { id: "channelsPage", title: "channels", description: "channels_desc", group: "settings", mobileGroup: "settings", icon: "MessageSquare", permission: "panel-session", capability: "channels", primary: true },
  { id: "repositoriesPage", title: "repositories", description: "repositories_desc", group: "settings", mobileGroup: "repositories", icon: "Folder", permission: "panel-session", capability: "repositories" },
  { id: "integrationsPage", title: "integrations", description: "integrations_desc", group: "settings", mobileGroup: "settings", icon: "Link2", permission: "panel-session", capability: "integrations", primary: true },
  { id: "providersPage", title: "providers", description: "providers_desc", group: "settings", mobileGroup: "settings", icon: "SlidersHorizontal", permission: "panel-session", capability: "models" },
  { id: "memoriesPage", title: "memories", description: "memories_desc", group: "settings", mobileGroup: "repositories", icon: "Brain", permission: "panel-session", capability: "memories" },
  { id: "storagePage", title: "storage", description: "storage_desc", group: "settings", mobileGroup: "repositories", icon: "Database", permission: "panel-session", capability: "storage" },
  { id: "policy", title: "policy", description: "policy_desc", group: "settings", mobileGroup: "settings", icon: "ShieldCheck", permission: "panel-session", capability: "policy" },
];
