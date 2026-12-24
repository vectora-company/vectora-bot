import type { m } from "./paraglide/messages.js";
import type { PanelIconName } from "./panel-icons.js";

type MessageKey = keyof typeof m;
type ViewSurface = "sidebar" | "workspace-tab";

interface PanelView {
  id: string;
  title: MessageKey;
  description: MessageKey;
  group: MessageKey;
  mobileGroup: MessageKey;
  permission: "panel-session";
  capability: string;
  surface: ViewSurface;
  icon: PanelIconName;
  primary?: boolean;
}

/** A view is a real destination with one job. The PR workspace tabs are
 * registered here too, while product settings remain independent pages. */
export const PANEL_VIEWS: readonly PanelView[] = [
  { id: "triage", title: "triage", description: "triage_desc", group: "monitoring", mobileGroup: "monitoring", permission: "panel-session", capability: "pull-requests", surface: "sidebar", icon: "Inbox", primary: true },
  { id: "prAutomations", title: "pr_automations", description: "triage_automations_desc", group: "monitoring", mobileGroup: "monitoring", permission: "panel-session", capability: "pull-requests", surface: "workspace-tab", icon: "GitPullRequest" },
  { id: "generalPage", title: "general", description: "general_desc", group: "preferences", mobileGroup: "preferences", permission: "panel-session", capability: "preferences", surface: "sidebar", icon: "Settings2" },
  { id: "persona", title: "persona", description: "persona_desc", group: "preferences", mobileGroup: "preferences", permission: "panel-session", capability: "persona", surface: "sidebar", icon: "UserRound" },
  { id: "channelsPage", title: "channels", description: "channels_desc", group: "integrations", mobileGroup: "integrations", permission: "panel-session", capability: "channels", surface: "sidebar", icon: "MessageSquare", primary: true },
  { id: "integrationsPage", title: "integrations", description: "integrations_desc", group: "integrations", mobileGroup: "integrations", permission: "panel-session", capability: "integrations", surface: "sidebar", icon: "Link2", primary: true },
  { id: "providersPage", title: "providers", description: "providers_desc", group: "configuration", mobileGroup: "configuration", permission: "panel-session", capability: "providers", surface: "sidebar", icon: "SlidersHorizontal" },
  { id: "modelsPage", title: "models", description: "models_desc", group: "configuration", mobileGroup: "configuration", permission: "panel-session", capability: "models", surface: "sidebar", icon: "Box" },
  { id: "decisionModelsPage", title: "decision_models", description: "decision_models_desc", group: "configuration", mobileGroup: "configuration", permission: "panel-session", capability: "decision-models", surface: "sidebar", icon: "Brain" },
  { id: "repositoriesPage", title: "repositories", description: "repositories_desc", group: "configuration", mobileGroup: "configuration", permission: "panel-session", capability: "repositories", surface: "sidebar", icon: "Folder" },
  { id: "userPage", title: "users", description: "user_desc", group: "administration", mobileGroup: "administration", permission: "panel-session", capability: "user", surface: "sidebar", icon: "UserRound" },
  { id: "accountPage", title: "account", description: "account_desc", group: "administration", mobileGroup: "administration", permission: "panel-session", capability: "account", surface: "sidebar", icon: "UserRound" },
  { id: "policy", title: "tools", description: "policy_desc", group: "administration", mobileGroup: "administration", permission: "panel-session", capability: "policy", surface: "sidebar", icon: "ShieldCheck" },
];
