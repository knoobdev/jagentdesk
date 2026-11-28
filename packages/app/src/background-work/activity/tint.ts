import { hexColorWithAlpha } from "@/utils/color";

/**
 * `color` at `alpha`. Native themes hand stylesheets hex values; on web Unistyles hands them CSS
 * variables (`var(--colors-accent)`), which only CSS itself can mix.
 */
export function tint(color: string, alpha: number): string {
  if (/^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i.test(color)) return hexColorWithAlpha(color, alpha);
  return `color-mix(in srgb, ${color} ${Math.round(alpha * 100)}%, transparent)`;
}
