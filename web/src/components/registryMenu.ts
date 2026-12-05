import { ACTIONS_CATALOG, registryText } from "@/lib/generated/registries";
import type { ContextMenuEntry } from "./ContextMenu";
import { formatShortcutKeycaps } from "./KeyboardShortcutsModal";

/** One node of a registry menu tree (`actions.json` `contextMenus`). */
export type RegistryMenuNode = (typeof ACTIONS_CATALOG.contextMenus)[keyof typeof ACTIONS_CATALOG.contextMenus][number];

/** The shell's handler for one registry action: nil leaves the item out. */
export type RegistryMenuHandlers = Partial<
  Record<keyof typeof ACTIONS_CATALOG.actions, { onSelect: () => void; label?: string; checked?: boolean }>
>;

/**
 * Resolves a registry menu tree (`actions.json` `contextMenus`) into menu
 * entries. An action renders only when `handlers` has it; a slot renders its
 * entries; a submenu with an entry in `submenus` uses that entry (null hides
 * it), any other submenu is resolved from its items and hidden when empty.
 * Dividers never lead, trail or repeat.
 */
export function resolveRegistryMenu(
  nodes: readonly RegistryMenuNode[],
  handlers: RegistryMenuHandlers,
  lang: string,
  slots: Record<string, ContextMenuEntry[]> = {},
  submenus: Record<string, ContextMenuEntry | null> = {},
): ContextMenuEntry[] {
  const out: ContextMenuEntry[] = [];
  const push = (entry: ContextMenuEntry) => {
    if (entry.kind === "divider" && (out.length === 0 || out.at(-1)?.kind === "divider")) return;
    out.push(entry);
  };
  for (const node of nodes) {
    if (node.kind === "divider") push({ kind: "divider" });
    else if (node.kind === "slot") for (const entry of slots[node.slot] ?? []) push(entry);
    else if (node.kind === "action") {
      const handler = handlers[node.id];
      if (!handler) continue;
      const action = ACTIONS_CATALOG.actions[node.id];
      const sc = "shortcut" in action ? (action.shortcut as { key: string; modifiers: readonly string[] }) : undefined;
      push({
        kind: "item",
        label: handler.label ?? registryText(action.title, lang),
        icon: action.icon,
        shortcut: sc ? formatShortcutKeycaps(sc, true).join("") : undefined,
        destructive: action.role === "destructive",
        checked: handler.checked,
        onSelect: handler.onSelect,
      });
    } else if (node.kind === "submenu") {
      if (node.id in submenus) {
        const entry = submenus[node.id];
        if (entry) push(entry);
        continue;
      }
      const items = resolveRegistryMenu(node.items as readonly RegistryMenuNode[], handlers, lang, slots, submenus);
      if (items.length > 0) push({ kind: "submenu", label: registryText(node.title, lang), icon: node.icon, items });
    }
  }
  if (out.at(-1)?.kind === "divider") out.pop();
  return out;
}
