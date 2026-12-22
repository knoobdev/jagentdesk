/** Stored as a block's answer when the user dismisses it; no Send text can equal it. */
export const DISMISSED_ANSWER = "\u0000dismissed";

/** Marks the answer before delivery so the press shows at once; puts the previous answer back if delivery fails. */
export async function answerThenDeliver(
  previous: string | null,
  text: string,
  setAnswer: (answer: string | null) => void,
  deliver: () => Promise<void>,
): Promise<void> {
  setAnswer(text);
  try {
    await deliver();
  } catch (cause) {
    setAnswer(previous);
    throw cause;
  }
}
