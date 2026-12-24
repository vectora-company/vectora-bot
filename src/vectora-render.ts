import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { SettingsField, SettingsSection, SettingsStack, SettingsTabHeader, SettingsRow, SettingsStatus } from "./vectora-ui/primitives.js";
import { Input } from "./vectora-ui/input.js";
import { Textarea } from "./vectora-ui/textarea.js";
import { Button } from "./vectora-ui/button.js";
import { Card } from "./vectora-ui/card.js";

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

export function vectoraField(label: string, control: string): string {
  const tag = /^<(input|textarea|select)\b/.exec(control)?.[1];
  const attrs = Object.fromEntries([...control.matchAll(/([\w-]+)="([^"]*)"/g)]
    .map(match => [match[1]!, match[2]!]));
  const id = attrs.id;
  if (!id) throw new Error("Campo sem identificador");
  let child: ReactNode;
  if (tag === "input") {
    child = createElement(Input, {
      id, type: attrs.type ?? "text", placeholder: attrs.placeholder,
      ...(attrs.min ? { min: attrs.min } : {}),
      className: "h-8 rounded-md bg-background px-2 shadow-none",
    });
  } else if (tag === "textarea") {
    child = createElement(Textarea, { id, rows: Number(attrs.rows ?? 3),
      className: "rounded-md bg-background p-2 shadow-none" });
  } else {
    child = createElement("div", { className: "contents", dangerouslySetInnerHTML: { __html: control } });
  }
  return html(createElement(SettingsField, { label, htmlFor: id, children: child }));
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

export function vectoraNavGroup(title: string, items: { id: string; title: string; icon: string; sub?: boolean; emphasis?: boolean }[]): string {
  return html(createElement("div", { className: "mb-3", "data-nav-group": true },
    ...(title ? [createElement("p", { className: "px-3 pb-1 text-2xs uppercase tracking-wide text-muted-foreground font-medium", children: title })] : []),
    ...items.map(item => createElement("button", {
      key: item.id, type: "button", "data-page": item.id,
      ...(item.id === "overview" ? { "aria-current": "page" } : {}),
      className: "flex w-full items-center gap-2 text-left py-1.5 text-xs text-muted-foreground hover:text-foreground hover:bg-muted/40 aria-[current=page]:bg-muted aria-[current=page]:text-foreground aria-[current=page]:font-medium " +
        (item.sub ? "pl-6 pr-3 " : "px-3 ") + (item.emphasis ? "font-semibold text-foreground" : ""),
      children: [
        createElement("span", { key: "icon", className: "inline-flex size-4 shrink-0", dangerouslySetInnerHTML: { __html: item.icon } }),
        createElement("span", { key: "title", children: item.title }),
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
    className: "h-8 w-full border-0 bg-transparent px-0 text-xs shadow-none focus-visible:ring-0 focus-visible:border-0",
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
