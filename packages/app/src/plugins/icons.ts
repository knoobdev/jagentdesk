import { createElement, type ComponentType, type ReactElement, useSyncExternalStore } from "react";
import { type LucideIcon } from "lucide-react-native";
import { View } from "react-native";
import {
  findSvgIconProblem,
  type PluginIconProps,
  type PluginSerializableIcon,
  type PluginSvgIcon,
} from "@jagentdesk/plugin";
import { type PluginIcon } from "@jagentdesk/plugin/client";
import { type IconProps } from "@jagentdesk/plugin/client/react-native";
import { SvgXml } from "react-native-svg";
import { LUCIDE_ICON_NAMES } from "./lucide-icon-names.generated";
import {
  getLucideIconSet,
  loadLucideIconSet,
  subscribeLucideIconSet,
  type LucideIconSet,
} from "./lucide-icon-set";

/** Host surfaces may thin a Lucide stroke; SVG and plugin components ignore it. */
type HostIconProps = PluginIconProps & { strokeWidth?: number };

/** A host-drawn icon. A plain function, so it stands in for any plugin icon component type. */
type HostIcon = (props: HostIconProps) => ReactElement | null;

const lucideIconComponents = new Map<string, HostIcon>();

const svgIconComponents = new Map<string, HostIcon>();

let lucideNames: Set<string> | null = null;

/**
 * Whether `name` is exported by Lucide as an icon: a base name, `<Name>Icon` or `Lucide<Name>`.
 * Answers from the generated name list, so validation never loads the icon set.
 */
function isKnownLucideName(name: string): boolean {
  lucideNames ??= new Set(LUCIDE_ICON_NAMES.split(","));
  if (lucideNames.has(name)) return true;
  if (name.startsWith("Lucide") && lucideNames.has(name.slice("Lucide".length))) return true;
  return name.endsWith("Icon") && lucideNames.has(name.slice(0, -"Icon".length));
}

function lucideIconFrom(set: LucideIconSet, name: string): LucideIcon | null {
  const candidate = Reflect.get(set, name);
  if (candidate === set.Icon || candidate === set.createLucideIcon) return null;
  return isComponent(candidate) ? (candidate as LucideIcon) : null;
}

/** The icon when the set is loaded; null for an unknown name or while the set loads. */
function findLucideIcon(name: string): LucideIcon | null {
  if (!isKnownLucideName(name)) return null;
  const set = getLucideIconSet();
  return set ? lucideIconFrom(set, name) : null;
}

/** Whether `name` is a Lucide icon, so a caller can fall back before drawing nothing. */
export function isLucideIconName(name: string): boolean {
  return isKnownLucideName(name);
}

function useLucideIconSet(): LucideIconSet | null {
  const set = useSyncExternalStore(subscribeLucideIconSet, getLucideIconSet, getLucideIconSet);
  if (!set) void loadLucideIconSet().catch(() => {});
  return set;
}

/**
 * A Lucide icon named by string. Until the set has loaded it keeps the icon's square, so the
 * layout does not move when the glyph appears.
 */
function LucideIconByName({
  name,
  size,
  color,
  strokeWidth,
}: HostIconProps & { name: string }): ReactElement | null {
  const set = useLucideIconSet();
  const Lucide = set ? lucideIconFrom(set, name) : null;
  if (Lucide) return createElement(Lucide, { size, color, strokeWidth });
  const side = size ?? 24;
  return createElement(View, { style: { width: side, height: side } });
}

function isComponent(value: unknown): boolean {
  return (
    typeof value === "function" ||
    (typeof value === "object" && value !== null && "$$typeof" in value)
  );
}

function isSvgIcon(icon: unknown): icon is PluginSvgIcon {
  return (
    typeof icon === "object" &&
    icon !== null &&
    !("$$typeof" in icon) &&
    typeof Reflect.get(icon, "svg") === "string"
  );
}

function isComponentIcon<Props extends PluginIconProps>(
  icon: PluginIcon<Props>,
): icon is ComponentType<Props> {
  return isComponent(icon);
}

function invalidIcon(owner: string, reason: string): Error {
  return new Error(`${owner} has an invalid icon: ${reason}`);
}

/** Validates an icon that is stored with the data it labels. Returns the normalized icon. */
export function parseSerializablePluginIcon(
  owner: string,
  icon: PluginSerializableIcon,
): PluginSerializableIcon {
  if (typeof icon === "string") {
    const name = icon.trim();
    if (!name) throw new Error(`${owner} has no icon`);
    if (!isKnownLucideName(name)) throw invalidIcon(owner, `unknown Lucide icon "${name}"`);
    return name;
  }
  if (!isSvgIcon(icon)) throw invalidIcon(owner, "expected a Lucide icon name or { svg }");
  const svg = icon.svg.trim();
  const problem = findSvgIconProblem(svg);
  if (problem) throw invalidIcon(owner, problem);
  return { svg };
}

/** Validates a contribution's icon once, at registration. Rendering trusts the result. */
export function parsePluginIcon<Props extends PluginIconProps>(
  owner: string,
  icon: PluginIcon<Props>,
): PluginIcon<Props> {
  if (isComponentIcon(icon)) return icon;
  if (typeof icon !== "string" && !isSvgIcon(icon)) {
    throw invalidIcon(owner, "expected a Lucide icon name, { svg }, or a component");
  }
  return parseSerializablePluginIcon(owner, icon);
}

function MissingIcon(): null {
  return null;
}

function createLucideIcon(name: string): HostIcon {
  function PluginLucideIcon({ size, color, strokeWidth }: HostIconProps) {
    return createElement(LucideIconByName, { name, size, color, strokeWidth });
  }
  PluginLucideIcon.displayName = `PluginLucideIcon(${name})`;
  return PluginLucideIcon;
}

function lucideIconComponent(name: string): HostIcon {
  const cached = lucideIconComponents.get(name);
  if (cached) return cached;
  if (!isKnownLucideName(name)) return MissingIcon;
  const icon = createLucideIcon(name);
  lucideIconComponents.set(name, icon);
  return icon;
}

function svgIconComponent(svg: string): HostIcon {
  const cached = svgIconComponents.get(svg);
  if (cached) return cached;
  function PluginSvgIcon({ size, color }: PluginIconProps) {
    return createElement(SvgXml, { xml: svg, width: size, height: size, color });
  }
  svgIconComponents.set(svg, PluginSvgIcon);
  return PluginSvgIcon;
}

/**
 * A stable component for a registered icon, for surfaces that take an icon component. Lucide and
 * SVG icons draw from `size` and `color` only; a plugin component receives every prop.
 */
export function pluginIconComponent<Props extends PluginIconProps>(
  icon: PluginIcon<Props>,
): ComponentType<Props> {
  if (typeof icon === "string") return lucideIconComponent(icon);
  if (isSvgIcon(icon)) return svgIconComponent(icon.svg);
  return icon;
}

export interface PluginIconViewProps extends PluginIconProps {
  icon: PluginIcon;
}

/** Draws a registered plugin icon. `color` tints Lucide icons and `currentColor` in SVG. */
export function PluginIconView({ icon, size, color }: PluginIconViewProps): ReactElement {
  return createElement(pluginIconComponent(icon), { size, color });
}

function isRenderable(icon: PluginIcon): boolean {
  if (typeof icon === "string") return isKnownLucideName(icon);
  if (isSvgIcon(icon)) return findSvgIconProblem(icon.svg) === null;
  return isComponent(icon);
}

/** The kit `Icon`. Plugin code passes it anything, so an unusable icon renders nothing. */
export function Icon(props: IconProps): ReactElement | null {
  const icon = props.icon === undefined ? props.name : props.icon;
  if (!isRenderable(icon)) return null;
  if (typeof icon === "string") {
    const Component = findLucideIcon(icon);
    if (Component) return createElement(Component, { size: props.size, color: props.color });
    // Lucide's own defaults, so the icon draws the same once the set has loaded.
    return createElement(LucideIconByName, {
      name: icon,
      size: props.size ?? 24,
      color: props.color ?? "currentColor",
    });
  }
  const size = props.size ?? 24;
  const color = props.color ?? "currentColor";
  return createElement(PluginIconView, { icon, size, color });
}

export function resolvePluginIcon<Props extends PluginIconProps>(
  icon: PluginIcon<Props>,
): ComponentType<Props> {
  return pluginIconComponent(parsePluginIcon("Plugin contribution", icon));
}
