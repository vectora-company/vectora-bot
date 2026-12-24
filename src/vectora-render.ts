import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { SettingsField, SettingsSection, SettingsStack, SettingsTabHeader, SettingsRow, SettingsStatus } from "./vectora-ui/primitives.js";
import { Input } from "./vectora-ui/input.js";
import { Textarea } from "./vectora-ui/textarea.js";
import { Button } from "./vectora-ui/button.js";
import { Card } from "./vectora-ui/card.js";
import { SegmentedControl } from "./vectora-ui/segmented-control.js";
import { panelIcon, type PanelIconName } from "./panel-icons.js";

const html = renderToStaticMarkup;
const raw = (content: string) => createElement("div", {
  className: "space-y-3", dangerouslySetInnerHTML: { __html: content },
});

/** Render the desktop's Settings primitives as static HTML. The panel's existing
 * event handlers attach to the same IDs, so no second client runtime is needed. */
export function vectoraSection(title: string, content: string, description?: string): string {
  return html(createElement(SettingsSection, {
    title, ...(description ? { description } : {}), className: "settings-section",
    children: raw(content),
  }));
}

export function vectoraStack(view: string, content: string, hidden = true): string {
  return html(createElement(SettingsStack, {
    "data-view": view, hidden, dangerouslySetInnerHTML: { __html: content },
  } as Parameters<typeof SettingsStack>[0]));
}

export function vectoraField(
  label: string, control: string,
  eyeLabels: { show: string; hide: string } = { show: "Show", hide: "Hide" },
): string {
  const tag = /^<(input|textarea|select)\b/.exec(control)?.[1];
  const attrs = Object.fromEntries([...control.matchAll(/([\w-]+)="([^"]*)"/g)]
    .map(match => [match[1]!, match[2]!]));
  const id = attrs.id;
  if (!id) throw new Error("Campo sem identificador");
  let child: ReactNode;
  if (tag === "input") {
    const input = createElement(Input, {
      id, type: attrs.type ?? "text", placeholder: attrs.placeholder,
      ...(attrs.min ? { min: attrs.min } : {}),
      ...(attrs.autocomplete ? { autoComplete: attrs.autocomplete } : {}),
      className: "h-8 rounded-md bg-background px-2 shadow-none" +
        (attrs.type === "password" ? " pr-8" : ""),
    });
    // Olho Eye/EyeOff do signin/integracoes-tab do desktop: botão absoluto
    // w-8 à direita alternando type password/text.
    child = attrs.type === "password"
      ? createElement("div", { className: "relative" }, input,
          createElement("button", {
            type: "button", "data-eye-toggle": id,
            "data-show-label": eyeLabels.show, "data-hide-label": eyeLabels.hide,
            "aria-label": eyeLabels.show,
            className: "absolute inset-y-0 right-0 flex items-center justify-center w-8 text-muted-foreground hover:text-foreground transition-colors [&_svg]:h-3.5 [&_svg]:w-3.5",
            dangerouslySetInnerHTML: { __html: panelIcon("Eye") },
          }))
      : input;
  } else if (tag === "textarea") {
    child = createElement(Textarea, { id, rows: Number(attrs.rows ?? 3),
      className: "rounded-md bg-background p-2 shadow-none" });
  } else {
    child = createElement("div", { className: "contents", dangerouslySetInnerHTML: { __html: control } });
  }
  return html(createElement(SettingsField, { label, htmlFor: id, children: child }));
}

/** SegmentedControl do desktop renderizado estático; o cliente liga o clique. */
export function vectoraSegmented(
  id: string, options: { value: string; label: string }[], value: string,
  ariaLabel: string,
): string {
  return html(createElement("div", { "data-segmented": id },
    createElement(SegmentedControl, {
      options: options.map(option => ({ id: option.value, label: option.label })),
      value, onChange: () => {}, "aria-label": ariaLabel,
    } as Parameters<typeof SegmentedControl>[0])));
}

/** Switch do desktop (ui/switch) como botão role=switch estático. */
export function vectoraSwitch(id: string, label: string, checked = false): string {
  return html(createElement("div", {
    className: "flex items-center justify-between gap-3",
  },
    createElement("span", { className: "text-xs font-medium text-foreground", children: label }),
    createElement("button", {
      type: "button", id, role: "switch", "aria-checked": checked,
      "aria-label": label, "data-state": checked ? "checked" : "unchecked",
      className: "peer inline-flex h-5 w-9 shrink-0 cursor-pointer items-center rounded-full border-2 border-transparent shadow-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background disabled:cursor-not-allowed disabled:opacity-50 data-[state=checked]:bg-primary data-[state=unchecked]:bg-input",
      children: createElement("span", {
        "data-slot": "switch-thumb",
        className: "pointer-events-none block h-4 w-4 rounded-full bg-background shadow-lg ring-0 transition-transform data-[state=checked]:translate-x-4 data-[state=unchecked]:translate-x-0",
        "data-state": checked ? "checked" : "unchecked",
      }),
    })));
}

export function vectoraHeader(title: string, description: string): string {
  return html(createElement(SettingsTabHeader, {
    title: createElement("span", { id: "title", tabIndex: -1 }, title),
    description: createElement("span", { id: "subtitle" }, description),
  }));
}

export function vectoraButton(label: string, id: string, variant: "default" | "outline" | "ghost" | "destructive" = "default", hidden = false): string {
  return html(createElement(Button, { id, type: "button", size: "sm", variant, hidden, children: label }));
}


export function vectoraMetric(label: string, id: string): string {
  return html(createElement(Card, {
    className: "gap-1 p-4",
    children: [
      createElement("span", { key: "label", className: "text-xs text-muted-foreground", children: label }),
      createElement("strong", { key: "value", id, className: "text-2xl font-semibold", children: "—" }),
    ],
  }));
}

export function vectoraNavGroup(title: string, items: { id: string; title: string; icon: PanelIconName }[]): string {
  // Rail de settings do desktop: rótulo e ícone Lucide com o mesmo peso visual.
  return html(createElement("div", { className: "mb-3", "data-nav-group": true },
    ...(title ? [createElement("p", { className: "px-3 pb-1 text-2xs uppercase tracking-wide text-muted-foreground font-medium", children: title })] : []),
    ...items.map(item => createElement("button", {
      key: item.id, type: "button", "data-page": item.id,
      ...(item.id === "triage" ? { "aria-current": "page" } : {}),
      className: "w-full flex items-center gap-2.5 text-left px-3 py-1.5 text-xs transition-colors text-muted-foreground hover:text-foreground hover:bg-muted/40 aria-[current=page]:bg-muted aria-[current=page]:text-foreground aria-[current=page]:font-medium",
      children: [
        createElement("span", { key: "icon", className: "nav-icon size-4 shrink-0", dangerouslySetInnerHTML: { __html: panelIcon(item.icon) } }),
        createElement("span", { key: "title", className: "truncate", children: item.title }),
      ],
    })),
  ));
}

export function vectoraStatusRow(title: string, value: string): string {
  return html(createElement(SettingsRow, { children: [
    createElement("span", { key: "title", children: title }),
    createElement(SettingsStatus, { key: "status", children: value }),
  ] }));
}

export function vectoraSearch(placeholder: string): string {
  return html(createElement(Input, {
    id: "sidebarSearch", type: "search", placeholder, "aria-label": placeholder,
    className: "h-8 w-full rounded-md border border-border bg-background px-2.5 text-xs shadow-none",
  }));
}

export function vectoraStatusTemplate(): string {
  return (["neutral", "success", "warning"] as const).map(tone =>
    html(createElement(SettingsRow, {
      ...{ "data-tone": tone },
      className: "flex-wrap",
      children: [
        createElement("span", { key: "title", "data-row-title": true }),
        createElement(SettingsStatus, { key: "status", tone }),
        createElement("small", { key: "detail", className: "w-full text-xs text-muted-foreground", "data-row-detail": true }),
      ],
    }))).join("");
}
