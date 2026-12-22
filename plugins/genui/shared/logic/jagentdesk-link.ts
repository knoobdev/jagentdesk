/**
 * Internal JAgentDesk routes a card may link to. Anything else with a jagentdesk:// scheme
 * (pairing, app-level actions, queries, fragments, userinfo, ports, `..`) is refused.
 */
const SEGMENT = "[A-Za-z0-9_-][A-Za-z0-9_.-]*";
const SAFE_JAGENTDESK_LINK = new RegExp(
  `^jagentdesk://(?:h/${SEGMENT}/(?:agent|workspace)/${SEGMENT}|settings(?:/${SEGMENT})*)/?$`,
);

export function isSafeJAgentDeskLink(raw: string): boolean {
  return SAFE_JAGENTDESK_LINK.test(raw.trim());
}

/** True for an http(s) URL or an allowlisted jagentdesk:// route. */
export function isOpenableUrl(raw: string): boolean {
  const text = raw.trim();
  return /^https?:\/\//i.test(text) || isSafeJAgentDeskLink(text);
}
