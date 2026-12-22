import { describe, expect, it } from "vitest";
import type { Action } from "./core/types";
import { actionsCarryNote, appendNote, buttonSendState, groupWantsNote } from "./logic/button-state";

const send = (text: string): Action => ({ kind: "action", type: "send", text });
const queue = (text: string): Action => ({ kind: "action", type: "queue", text });
const open: Action = { kind: "action", type: "openUrl", url: "https://example.com" };

describe("buttonSendState", () => {
  it("stays open before the block has replied", () => {
    expect(buttonSendState([send("Add 👍")], null)).toBe("open");
  });

  it("marks the button whose Send went out as chosen", () => {
    expect(buttonSendState([send("Add 👍")], "Add 👍")).toBe("chosen");
  });

  it("locks the block's other Send buttons", () => {
    expect(buttonSendState([send("Skip")], "Add 👍")).toBe("locked");
  });

  it("matches a Send that follows other actions in the same button", () => {
    expect(buttonSendState([open, send("Done")], "Done")).toBe("chosen");
  });

  it("leaves buttons without a Send pressable", () => {
    expect(buttonSendState([open], "Add 👍")).toBe("open");
  });

  it("locks Send buttons in a superseded block", () => {
    expect(buttonSendState([send("Add 👍")], null, true)).toBe("locked");
  });

  it("marks a Send pressed with a note as chosen", () => {
    expect(buttonSendState([send("方案 A")], "方案 A\n\n先做第一步")).toBe("chosen");
  });
});

describe("appendNote", () => {
  it("appends the note after the preset Send text", () => {
    expect(appendNote([send("Go")], "  extra  ")).toEqual({ actions: [send("Go\n\nextra")], mode: "send" });
  });

  it("attaches to the first Send when other actions come first", () => {
    expect(appendNote([open, send("Done")], "note")).toEqual({ actions: [open, send("Done\n\nnote")], mode: "send" });
  });

  it("leaves Queue toggles untouched and reports queue mode", () => {
    expect(appendNote([queue("Pick A")], "note")).toEqual({ actions: [queue("Pick A")], mode: "queue" });
  });

  it("ignores the note for buttons that neither send nor queue", () => {
    expect(appendNote([open], "note")).toEqual({ actions: [open], mode: null });
  });

  it("does nothing for a blank note", () => {
    expect(appendNote([send("Go")], "  ")).toEqual({ actions: [send("Go")], mode: null });
  });

  it("sends just the note when the preset text is empty", () => {
    expect(appendNote([send("")], "note")).toEqual({ actions: [send("note")], mode: "send" });
  });
});

describe("actionsCarryNote", () => {
  it("is true for Send and Queue, false otherwise", () => {
    expect(actionsCarryNote([send("Go")])).toBe(true);
    expect(actionsCarryNote([queue("Go")])).toBe(true);
    expect(actionsCarryNote([open])).toBe(false);
    expect(actionsCarryNote([])).toBe(false);
  });
});

describe("groupWantsNote", () => {
  const actionsOf = (props: Record<string, unknown>) => (props.action as Action[] | undefined) ?? [send(String(props.label))];
  const button = (props: Record<string, unknown>) => ({ type: "Button", props });

  it("is off by default", () => {
    expect(groupWantsNote([button({ label: "Go" })], actionsOf)).toBe(false);
  });
  it("is on when a Send button sets note: true", () => {
    expect(groupWantsNote([button({ label: "Go", note: true })], actionsOf)).toBe(true);
  });
  it("stays off for note: true on a button that neither sends nor queues", () => {
    expect(groupWantsNote([button({ label: "Open", note: true, action: [open] })], actionsOf)).toBe(false);
  });
  it("stays off when the group has an Other() box", () => {
    expect(groupWantsNote([button({ label: "Go", note: true }), { type: "Other", props: {} }], actionsOf)).toBe(false);
  });
});
