package dev.jagentdesk.deviceagent

import android.accessibilityservice.AccessibilityService
import android.os.Build
import android.view.KeyEvent
import android.view.View
import android.view.accessibility.AccessibilityNodeInfo
import dev.jagentdesk.deviceagent.core.wire.ErrorCode
import dev.jagentdesk.deviceagent.core.wire.wireError
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

/**
 * `type` and `key` on a touch device. Accessibility cannot inject key events, so:
 * 1. When the owner picked the "JAgentDesk remote keyboard" as the keyboard, text and keys go
 *    through its InputConnection (real key events, works in every text field).
 * 2. Otherwise text is inserted at the cursor of the focused field with ACTION_SET_TEXT (any
 *    Unicode, e.g. Vietnamese), and keys map to accessibility actions (IME enter, selection,
 *    copy/paste, cursor movement, focus, back).
 */
object Typing {
    private val NAMED = setOf(
        "enter", "tab", "space", "backspace", "delete", "escape", "up", "down", "left", "right", "home", "end",
        "pageup", "pagedown", "insert", "ctrl", "alt", "shift", "cmd", "super",
    ) + (1..24).map { "f$it" }

    private val MODIFIERS = setOf("ctrl", "alt", "shift", "cmd", "super")

    /** `ctrl+a` → (modifiers, key). Unknown names → bad_request, per the protocol. */
    fun parse(chord: String): Pair<Set<String>, String> {
        val parts = chord.lowercase().split('+').map { it.trim() }.map { if (it == "plus") "+" else it }
        if (parts.any { it.isEmpty() }) wireError(ErrorCode.BAD_REQUEST, "bad key chord \"$chord\"")
        for (p in parts) {
            val ok = p in NAMED || (p.length == 1 && p.codePointCount(0, 1) == 1 && !p[0].isWhitespace())
            if (!ok) wireError(ErrorCode.BAD_REQUEST, "unknown key \"$p\"")
        }
        val mods = parts.dropLast(1).toSet()
        if (mods.any { it !in MODIFIERS }) wireError(ErrorCode.BAD_REQUEST, "bad key chord \"$chord\"")
        return mods to parts.last()
    }

    suspend fun type(s: ControlService, runtime: AgentRuntime, text: String) = withContext(Dispatchers.Main) {
        if (text.isEmpty()) return@withContext
        AgentIme.active()?.let { ime ->
            if (ime.commit(text)) return@withContext
        }
        val node = s.focusedInput()
            ?: wireError(ErrorCode.NOT_FOUND, "No text field has focus. Tap a text field first.")
        if (!node.isEditable) wireError(ErrorCode.NOT_SUPPORTED, "The focused element is not editable. Tap a text field first.")
        val current = currentText(node)
        val start = node.textSelectionStart.takeIf { it in 0..current.length } ?: current.length
        val end = node.textSelectionEnd.takeIf { it in start..current.length } ?: start
        val next = current.substring(0, start) + text + current.substring(end)
        if (!s.setText(node, next)) {
            wireError(ErrorCode.NOT_SUPPORTED, "This field does not accept text from accessibility. Choose \"${runtime.context.getString(R.string.ime_label)}\" as the keyboard on the device and try again.")
        }
        s.setSelection(node, start + text.length, start + text.length)
    }

    private fun currentText(node: AccessibilityNodeInfo): String {
        val t = node.text?.toString() ?: return ""
        if (Build.VERSION.SDK_INT >= 26 && node.isShowingHintText) return ""
        return t
    }

    suspend fun keys(s: ControlService, chords: List<String>) = withContext(Dispatchers.Main) {
        val parsed = chords.map { parse(it) } // validate all before pressing any
        for ((mods, key) in parsed) {
            val ime = AgentIme.active()
            if (ime != null && ime.sendKey(mods, key)) continue
            press(s, mods, key)
        }
    }

    private fun press(s: ControlService, mods: Set<String>, key: String) {
        val node = s.focusedInput()
        fun need(): AccessibilityNodeInfo = node ?: wireError(ErrorCode.NOT_FOUND, "No text field has focus for \"$key\". Tap a text field first.")
        fun ok(b: Boolean) {
            if (!b) wireError(ErrorCode.NOT_SUPPORTED, "The focused element refused \"${(mods + key).joinToString("+")}\"")
        }
        val ctrl = "ctrl" in mods || "cmd" in mods
        when {
            key == "escape" && mods.isEmpty() -> ok(s.global(AccessibilityService.GLOBAL_ACTION_BACK))
            key == "enter" && mods.isEmpty() -> {
                val n = need()
                if (Build.VERSION.SDK_INT >= 30) {
                    ok(n.performAction(AccessibilityNodeInfo.AccessibilityAction.ACTION_IME_ENTER.id))
                } else {
                    wireError(ErrorCode.NOT_SUPPORTED, "Enter needs Android 11, or the JAgentDesk remote keyboard chosen as the keyboard")
                }
            }
            (key == "backspace" || key == "delete") && mods.isEmpty() -> {
                val n = need()
                val t = currentText(n)
                var a = n.textSelectionStart.takeIf { it in 0..t.length } ?: t.length
                var b = n.textSelectionEnd.takeIf { it in a..t.length } ?: a
                if (a == b) {
                    if (key == "backspace" && a > 0) a = t.offsetByCodePoints(a, -1) else if (key == "delete" && b < t.length) b = t.offsetByCodePoints(b, 1)
                }
                ok(s.setText(n, t.substring(0, a) + t.substring(b)))
                s.setSelection(n, a, a)
            }
            key == "space" && mods.isEmpty() -> {
                val n = need()
                val t = currentText(n)
                val a = n.textSelectionStart.takeIf { it in 0..t.length } ?: t.length
                val b = n.textSelectionEnd.takeIf { it in a..t.length } ?: a
                ok(s.setText(n, t.substring(0, a) + " " + t.substring(b)))
                s.setSelection(n, a + 1, a + 1)
            }
            ctrl && key == "a" -> need().let { n -> ok(s.setSelection(n, 0, currentText(n).length)) }
            ctrl && key == "c" -> ok(need().performAction(AccessibilityNodeInfo.ACTION_COPY))
            ctrl && key == "x" -> ok(need().performAction(AccessibilityNodeInfo.ACTION_CUT))
            ctrl && key == "v" -> ok(need().performAction(AccessibilityNodeInfo.ACTION_PASTE))
            key in setOf("left", "right", "up", "down") -> {
                val n = need()
                val gran = if (key == "left" || key == "right") AccessibilityNodeInfo.MOVEMENT_GRANULARITY_CHARACTER else AccessibilityNodeInfo.MOVEMENT_GRANULARITY_LINE
                val args = android.os.Bundle().apply {
                    putInt(AccessibilityNodeInfo.ACTION_ARGUMENT_MOVEMENT_GRANULARITY_INT, gran)
                    putBoolean(AccessibilityNodeInfo.ACTION_ARGUMENT_EXTEND_SELECTION_BOOLEAN, "shift" in mods)
                }
                val action = if (key == "left" || key == "up") AccessibilityNodeInfo.ACTION_PREVIOUS_AT_MOVEMENT_GRANULARITY else AccessibilityNodeInfo.ACTION_NEXT_AT_MOVEMENT_GRANULARITY
                ok(n.performAction(action, args))
            }
            (key == "home" || key == "end") && mods.isEmpty() && node != null && node.isEditable -> {
                val pos = if (key == "home") 0 else currentText(node).length
                ok(s.setSelection(node, pos, pos))
            }
            key == "tab" -> {
                val n = need()
                val next = n.focusSearch(if ("shift" in mods) View.FOCUS_BACKWARD else View.FOCUS_FORWARD)
                    ?: wireError(ErrorCode.NOT_FOUND, "No next field to move to")
                ok(next.performAction(AccessibilityNodeInfo.ACTION_FOCUS) || next.performAction(AccessibilityNodeInfo.ACTION_CLICK))
            }
            else -> wireError(
                ErrorCode.NOT_SUPPORTED,
                "\"${(mods + key).joinToString("+")}\" needs a keyboard. Choose the JAgentDesk remote keyboard on the device, or use device_type / device_button.",
            )
        }
    }

    /** Android key codes for the remote keyboard. */
    fun keyCode(key: String): Int? = when (key) {
        "enter" -> KeyEvent.KEYCODE_ENTER
        "tab" -> KeyEvent.KEYCODE_TAB
        "space" -> KeyEvent.KEYCODE_SPACE
        "backspace" -> KeyEvent.KEYCODE_DEL
        "delete" -> KeyEvent.KEYCODE_FORWARD_DEL
        "escape" -> KeyEvent.KEYCODE_ESCAPE
        "up" -> KeyEvent.KEYCODE_DPAD_UP
        "down" -> KeyEvent.KEYCODE_DPAD_DOWN
        "left" -> KeyEvent.KEYCODE_DPAD_LEFT
        "right" -> KeyEvent.KEYCODE_DPAD_RIGHT
        "home" -> KeyEvent.KEYCODE_MOVE_HOME
        "end" -> KeyEvent.KEYCODE_MOVE_END
        "pageup" -> KeyEvent.KEYCODE_PAGE_UP
        "pagedown" -> KeyEvent.KEYCODE_PAGE_DOWN
        "insert" -> KeyEvent.KEYCODE_INSERT
        else -> when {
            key.length == 1 && key[0] in 'a'..'z' -> KeyEvent.KEYCODE_A + (key[0] - 'a')
            key.length == 1 && key[0] in '0'..'9' -> KeyEvent.KEYCODE_0 + (key[0] - '0')
            key.startsWith("f") && key.drop(1).toIntOrNull() in 1..12 -> KeyEvent.KEYCODE_F1 + key.drop(1).toInt() - 1
            else -> null
        }
    }
}
