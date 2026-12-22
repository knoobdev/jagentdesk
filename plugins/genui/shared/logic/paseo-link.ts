/**
 * Internal Paseo routes a card may link to. Anything else with a paseo:// scheme
 * (pairing, app-level actions, queries, fragments, userinfo, ports, `..`) is refused.
 */
const SEGMENT = "[A-Za-z0-9_-][A-Za-z0-9_.-]*";
const SAFE_PASEO_LINK = new RegExp(
  `^paseo://(?:h/${SEGMENT}/(?:agent|workspace)/${SEGMENT}|settings(?:/${SEGMENT})*)/?$`,
);

export function isSafePaseoLink(raw: string): boolean {
  return SAFE_PASEO_LINK.test(raw.trim());
}

/** True for an http(s) URL or an allowlisted paseo:// route. */
export function isOpenableUrl(raw: string): boolean {
  const text = raw.trim();
  return /^https?:\/\//i.test(text) || isSafePaseoLink(text);
}
