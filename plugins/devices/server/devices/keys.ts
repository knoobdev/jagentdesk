import { SIM_KEYS, type SimKey } from "@jagentdesk/protocol/simulator/rpc-schemas";

// Named keys typed straight into the live view (ADR-0080) → what each platform presses.

export function isSimKey(key: string): key is SimKey {
  return (SIM_KEYS as readonly string[]).includes(key);
}

// iOS: WebDriverAgent's /wda/keys types XCUIKeyboardKey values; the arrows, Home/End and Page
// keys are the NS*FunctionKey characters. A soft keyboard ignores the ones it has no key for.
export const IOS_KEY_TEXT: Record<SimKey, string> = {
  enter: "\n",
  backspace: "\b",
  delete: "\u007f",
  tab: "\t",
  escape: "\u001b",
  up: "",
  down: "",
  left: "",
  right: "",
  home: "",
  end: "",
  pageup: "",
  pagedown: "",
  space: " ",
};

// Android KeyEvent keycodes (scrcpy's control socket or `input keyevent`).
export const ANDROID_KEY_CODES: Record<SimKey, number> = {
  enter: 66, // KEYCODE_ENTER
  backspace: 67, // KEYCODE_DEL
  delete: 112, // KEYCODE_FORWARD_DEL
  tab: 61, // KEYCODE_TAB
  escape: 111, // KEYCODE_ESCAPE
  up: 19, // KEYCODE_DPAD_UP
  down: 20, // KEYCODE_DPAD_DOWN
  left: 21, // KEYCODE_DPAD_LEFT
  right: 22, // KEYCODE_DPAD_RIGHT
  home: 122, // KEYCODE_MOVE_HOME
  end: 123, // KEYCODE_MOVE_END
  pageup: 92, // KEYCODE_PAGE_UP
  pagedown: 93, // KEYCODE_PAGE_DOWN
  space: 62, // KEYCODE_SPACE
};
