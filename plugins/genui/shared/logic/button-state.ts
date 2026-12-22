import type { Action } from "../core/types";

/**
 * Whether a Button can still be pressed once its block has replied.
 *
 * - "open": nothing was sent from this block yet, or the button sends nothing
 *   (it only opens a link, copies, queues or sets state).
 * - "chosen": this button's Send is the reply that went out.
 * - "locked": another Send from the same block went out (or the block was
 *   superseded), so this one would answer a question that's already answered.
 */
export type ButtonSendState = "open" | "chosen" | "locked";

export function buttonSendState(
  actions: readonly Action[],
  answer: string | null,
  superseded = false,
): ButtonSendState {
  const sends = actions.flatMap((action) => (action.type === "send" ? [action.text] : []));
  if (sends.length === 0) return "open";
  // A button pressed with a note sends `preset\n\nnote`; that still counts as chosen.
  if (
    answer !== null &&
    sends.some((text) => answer === text || answer.startsWith(`${text}\n\n`))
  )
    return "chosen";
  if (answer !== null || superseded) return "locked";
  return "open";
}

/** How a button group's free-text note rides along with the pressed button. */
export type NoteMode = "send" | "queue" | null;

/**
 * Attach the note the user typed beside the buttons to a press:
 * - a Send carries it after the preset text (`preset\n\nnote`);
 * - a Queue-only button keeps its toggle text untouched and the caller queues
 *   the note as its own reply entry instead;
 * - buttons that neither send nor queue (copy, open link, set state) ignore it.
 */
export function appendNote(
  actions: readonly Action[],
  note: string,
): { actions: Action[]; mode: NoteMode } {
  const trimmed = note.trim();
  if (trimmed === "") return { actions: [...actions], mode: null };
  const sendIndex = actions.findIndex((action) => action.type === "send");
  if (sendIndex !== -1) {
    return {
      actions: actions.map((action, index) =>
        index === sendIndex && action.type === "send"
          ? { ...action, text: action.text.trim() === "" ? trimmed : `${action.text}\n\n${trimmed}` }
          : action,
      ),
      mode: "send",
    };
  }
  if (actions.some((action) => action.type === "queue")) return { actions: [...actions], mode: "queue" };
  return { actions: [...actions], mode: null };
}

/** True when pressing one of these buttons would send or queue text a note can ride on. */
export function actionsCarryNote(actions: readonly Action[]): boolean {
  return actions.some((action) => action.type === "send" || action.type === "queue");
}

/** A button group shows the note field only when a Send/Queue Button opts in with `note: true`; Other() already offers free text. */
export function groupWantsNote<P extends Readonly<Record<string, unknown>>>(buttons: readonly { type: string; props: P }[], actionsOf: (props: P) => readonly Action[]): boolean {
  return (
    !buttons.some((b) => b.type === "Other") &&
    buttons.some((b) => b.type === "Button" && b.props.note === true && actionsCarryNote(actionsOf(b.props)))
  );
}
