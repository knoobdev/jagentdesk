/** Put this in an agent's system prompt to keep the GenUI instructions and render_ui tool out of it. */
export const GENUI_OFF_MARKER = "[paseo-plugin-genui:off]";
/** paseo-bots opens every bot chat's system prompt with this line (shared/bot.ts promptSections). */
const PASEO_BOTS_PERSONA = /^You are .+, a personal bot running inside Paseo\./;

/** Env flag set at agent.create so agent.session_open, which has no system prompt, can skip render_ui. */
export const GENUI_OFF_ENV = "PASEO_PLUGIN_GENUI_OFF";

/** Surfaces that draw replies as plain Markdown show ```ui blocks as raw code, so they get neither instructions nor the tool. */
export function genuiOptedOut(systemPrompt: string): boolean {
  return systemPrompt.includes(GENUI_OFF_MARKER) || PASEO_BOTS_PERSONA.test(systemPrompt);
}
