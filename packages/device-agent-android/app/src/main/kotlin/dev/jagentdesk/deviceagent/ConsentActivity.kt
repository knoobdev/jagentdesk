package dev.jagentdesk.deviceagent

import android.app.Activity
import android.os.Bundle
import android.os.SystemClock
import android.view.WindowManager
import android.widget.CheckBox
import android.widget.TextView
import dev.jagentdesk.deviceagent.core.agent.ConsentRequest
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.cancel
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

/**
 * "Ask me each time": the full-screen question for one control session. The owner may untick
 * shell or files. It closes by itself when the host stops waiting (2 minutes) or after Stop.
 */
class ConsentActivity : Activity() {
    companion object {
        const val EXTRA_SESSION = "sessionId"

        fun scopeLabel(scope: String) = when (scope) {
            "screen" -> "see the screen"
            "input" -> "tap, swipe and type"
            "shell" -> "run commands in the app's storage"
            "files" -> "send and fetch files"
            else -> scope
        }
    }

    private val ui = CoroutineScope(Dispatchers.Main + Job())
    private val rt get() = App.runtime(this)
    private var shownSession: String? = null

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        // The pending list decides what this screen shows: the asked-for request, else the next
        // one, else it closes. Answering never finishes the screen directly, so a request that
        // arrives while the previous one closes is shown instead of being lost.
        ui.launch { rt.pendingConsents.collect { sync() } }
    }

    private fun sync() {
        val list = rt.pendingConsents.value
        val want = intent?.getStringExtra(EXTRA_SESSION)
        val req = list.firstOrNull { it.sessionId == want && it.sessionId != answered }
            ?: list.firstOrNull { it.sessionId != answered }
        if (req == null) {
            finish()
        } else if (req.sessionId != shownSession) {
            show(req)
        }
    }

    override fun onResume() {
        super.onResume()
        sync()
    }

    /** The session just answered; hidden until the list drops it. */
    private var answered: String? = null

    private fun answer(sessionId: String, granted: Boolean, scopes: List<String>) {
        answered = sessionId
        shownSession = null
        rt.answerConsent(sessionId, granted, scopes)
        sync()
    }

    override fun onNewIntent(intent: android.content.Intent?) {
        super.onNewIntent(intent)
        setIntent(intent)
        sync()
    }

    override fun onDestroy() {
        ui.cancel()
        super.onDestroy()
    }

    private fun show(req: ConsentRequest) {
        shownSession = req.sessionId
        val deadline = SystemClock.elapsedRealtime() + req.timeoutMs
        Ui.page(this) {
            Ui.title(this, "Allow remote control?")
            val who = req.agentTitle?.takeIf { it.isNotBlank() }
            Ui.text(this, if (who != null) "$who on ${req.host} wants to control this device." else "${req.host} wants to control this device.", size = 16f)
            Ui.text(this, "It will be able to:", muted = true)
            val boxes = req.scopes.map { sc ->
                CheckBox(context).apply {
                    text = scopeLabel(sc)
                    isChecked = true
                    // Seeing the screen and touching it are the session itself; shell and files are optional.
                    isEnabled = sc == "shell" || sc == "files"
                    tag = sc
                    setTextColor(getColor(R.color.text))
                    addView(this)
                }
            }
            Ui.text(this, "Everything on screen is visible to it, including passwords you type. A red notification with Stop stays while it is in control.", muted = true)
            val countdown: TextView = Ui.text(this, "", muted = true)
            Ui.button(this, "Allow") { answer(req.sessionId, true, boxes.filter { it.isChecked }.map { it.tag as String }) }
            Ui.button(this, "Deny", danger = true) { answer(req.sessionId, false, emptyList()) }
            ui.launch {
                while (shownSession == req.sessionId) {
                    val left = (deadline - SystemClock.elapsedRealtime()) / 1000
                    if (left < 0) break
                    // Coarse on purpose: a 1 Hz label keeps the window busy for accessibility
                    // services and screen readers for the whole two minutes.
                    countdown.text = "Closes in about ${((left + 14) / 15) * 15} s if you do not answer"
                    delay(15_000)
                }
            }
        }
    }
}

/** Trampoline for the system screen-capture prompt (MediaProjection). */
class ScreenCaptureActivity : Activity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val mpm = getSystemService(android.media.projection.MediaProjectionManager::class.java)
        @Suppress("DEPRECATION")
        startActivityForResult(mpm.createScreenCaptureIntent(), 1)
    }

    @Deprecated("Activity result API of the platform Activity")
    override fun onActivityResult(requestCode: Int, resultCode: Int, data: android.content.Intent?) {
        @Suppress("DEPRECATION")
        super.onActivityResult(requestCode, resultCode, data)
        App.runtime(this).projection.onResult(resultCode, data)
        finish()
    }
}

/** The device's own activity log (newest first): who did what, when. Never content. */
class ActivityLogActivity : Activity() {
    companion object {
        fun line(e: kotlinx.serialization.json.JsonObject): String {
            fun s(k: String) = (e[k] as? kotlinx.serialization.json.JsonPrimitive)?.content
            val ts = s("ts_ms")?.toLongOrNull()?.let { java.text.SimpleDateFormat("MMM d HH:mm:ss", java.util.Locale.getDefault()).format(java.util.Date(it)) } ?: ""
            val who = listOfNotNull(s("agent"), s("host")).joinToString(" @ ")
            val detail = (e["detail"] as? kotlinx.serialization.json.JsonObject)?.entries
                ?.filter { it.key != "ms" }?.joinToString(" ") { "${it.key}=${(it.value as? kotlinx.serialization.json.JsonPrimitive)?.content ?: it.value}" } ?: ""
            return "$ts  ${s("op")} ${s("result")}${s("error")?.let { " ($it)" } ?: ""}  $who  $detail".trim()
        }
    }

    override fun onResume() {
        super.onResume()
        val entries = App.runtime(this).audit.tail(300)
        Ui.page(this) {
            Ui.title(this, "Activity")
            Ui.text(this, "Sessions, control requests and actions on this device. Screens, typed text and file contents are never logged.", muted = true)
            if (entries.isEmpty()) Ui.text(this, "Nothing yet.")
            for (e in entries) Ui.text(this, line(e), size = 12f)
        }
    }
}
