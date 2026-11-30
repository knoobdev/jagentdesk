package dev.jagentdesk.deviceagent

import android.inputmethodservice.InputMethodService
import android.os.SystemClock
import android.view.Gravity
import android.view.KeyEvent
import android.view.View
import android.view.inputmethod.InputMethodManager
import android.widget.Button
import android.widget.LinearLayout
import android.widget.TextView

/**
 * Optional "JAgentDesk remote keyboard". When the owner picks it as the keyboard, remote typing
 * and keys arrive as real input (InputConnection), so they work in fields that ignore accessibility
 * text (web views, games, some Compose fields). It shows a slim bar, not a keyboard.
 */
class AgentIme : InputMethodService() {
    companion object {
        @Volatile
        private var current: AgentIme? = null

        /** The remote keyboard when it is the active keyboard of a focused field. */
        fun active(): AgentIme? = current?.takeIf { it.currentInputConnection != null && it.inputStarted }
    }

    private var inputStarted = false

    override fun onCreate() {
        super.onCreate()
        current = this
    }

    override fun onDestroy() {
        if (current === this) current = null
        super.onDestroy()
    }

    override fun onStartInput(attribute: android.view.inputmethod.EditorInfo?, restarting: Boolean) {
        super.onStartInput(attribute, restarting)
        inputStarted = true
    }

    override fun onFinishInput() {
        inputStarted = false
        super.onFinishInput()
    }

    override fun onCreateInputView(): View {
        val pad = (12 * resources.displayMetrics.density).toInt()
        return LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            setPadding(pad, pad / 2, pad, pad / 2)
            addView(TextView(this@AgentIme).apply {
                text = getString(R.string.ime_label)
                layoutParams = LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f)
            })
            addView(Button(this@AgentIme).apply {
                text = "Switch keyboard"
                setOnClickListener {
                    val imm = getSystemService(InputMethodManager::class.java)
                    if (android.os.Build.VERSION.SDK_INT >= 28) switchToNextInputMethod(false) else imm.showInputMethodPicker()
                }
            })
        }
    }

    fun commit(text: String): Boolean = currentInputConnection?.commitText(text, 1) ?: false

    fun sendKey(mods: Set<String>, key: String): Boolean {
        val ic = currentInputConnection ?: return false
        if (key == "enter" && mods.isEmpty()) {
            val action = currentInputEditorInfo?.imeOptions?.and(android.view.inputmethod.EditorInfo.IME_MASK_ACTION) ?: 0
            if (action != 0 && action != android.view.inputmethod.EditorInfo.IME_ACTION_NONE) return ic.performEditorAction(action)
        }
        val code = Typing.keyCode(key) ?: return if (mods.isEmpty() && key.length <= 2) ic.commitText(key, 1) else false
        var meta = 0
        if ("ctrl" in mods || "cmd" in mods) meta = meta or KeyEvent.META_CTRL_ON or KeyEvent.META_CTRL_LEFT_ON
        if ("shift" in mods) meta = meta or KeyEvent.META_SHIFT_ON or KeyEvent.META_SHIFT_LEFT_ON
        if ("alt" in mods) meta = meta or KeyEvent.META_ALT_ON or KeyEvent.META_ALT_LEFT_ON
        val now = SystemClock.uptimeMillis()
        val down = ic.sendKeyEvent(KeyEvent(now, now, KeyEvent.ACTION_DOWN, code, 0, meta))
        val up = ic.sendKeyEvent(KeyEvent(now, SystemClock.uptimeMillis(), KeyEvent.ACTION_UP, code, 0, meta))
        return down && up
    }
}
