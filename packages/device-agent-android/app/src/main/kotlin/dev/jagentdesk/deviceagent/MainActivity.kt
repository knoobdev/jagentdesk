package dev.jagentdesk.deviceagent

import android.app.Activity
import android.app.AlertDialog
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.provider.Settings as AndroidSettings
import android.widget.LinearLayout
import android.widget.RadioButton
import android.widget.RadioGroup
import dev.jagentdesk.deviceagent.core.agent.Settings
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.cancel
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.launch

/**
 * Status, the guided setup (restricted settings → accessibility → notifications → battery),
 * the owner's settings, allowed folders, Stop / Pause and the activity log.
 */
class MainActivity : Activity() {
    private val ui = CoroutineScope(Dispatchers.Main + Job())
    private val rt get() = App.runtime(this)

    companion object {
        private const val PICK_FOLDER = 10
        private const val ASK_NOTIFICATIONS = 11
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        ui.launch {
            // Do not wipe a settings field the owner is editing.
            combine(rt.connection, rt.controlledBy) { a, b -> a to b }.collect { if (currentFocus !is android.widget.EditText) render() }
        }
    }

    override fun onResume() {
        super.onResume()
        render()
    }

    override fun onDestroy() {
        ui.cancel()
        super.onDestroy()
    }

    private fun render() {
        val st = rt.connection.value
        val who = rt.controlledBy.value
        val s = rt.agent.settings
        Ui.page(this) {
            Ui.title(this, getString(R.string.app_name))
            Ui.card(this) {
                if (who != null) {
                    Ui.text(this, "Being controlled by $who", size = 17f).setTextColor(getColor(R.color.danger))
                    Ui.button(this, "Stop", danger = true) { rt.agent.stop() }
                    Ui.button(this, "Pause control") { rt.agent.setPaused(true) }
                } else {
                    Ui.text(this, statusLine(), size = 16f)
                    st.detail?.takeIf { st.phase != "online" }?.let { Ui.text(this, it, muted = true) }
                    if (rt.agent.paused) Ui.button(this, "Resume control") { rt.agent.setPaused(false) }
                    if (st.phase == "offline" || st.phase == "rejected" || st.phase == "disabled" || st.phase == "host_disconnected") Ui.button(this, "Reconnect") { rt.client.reconnectNow() }
                }
                if (rt.store.pairing() == null) {
                    Ui.button(this, "Pair with a host") { startActivity(Intent(this@MainActivity, PairActivity::class.java)) }
                }
            }

            setupChecklist(this)

            Ui.heading(this, "Settings")
            Ui.card(this) {
                Ui.text(this, "Device name", muted = true)
                val name = Ui.field(this, "Device name", s.name)
                Ui.text(this, "When a host asks for control", muted = true)
                val group = RadioGroup(context).apply {
                    addView(RadioButton(context).apply { id = 1; text = "Ask me each time" })
                    addView(RadioButton(context).apply { id = 2; text = "Allow unattended" })
                    check(if (s.mode == "unattended") 2 else 1)
                }
                addView(group)
                val shell = Ui.toggle(this, "Allow shell (inside this app's storage)", s.allowShell) {}
                val files = Ui.toggle(this, "Allow file transfer", s.allowFiles) {}
                val clipboard = Ui.toggle(this, "Share clipboard with the host", s.allowClipboard) {}
                Ui.text(this, "Relay server (empty = the hosted relay)", muted = true)
                val relay = Ui.field(this, "desk-relay.jagents.workers.dev", s.relay)
                Ui.button(this, "Save settings") {
                    val mode = if (group.checkedRadioButtonId == 2) "unattended" else "ask"
                    val next = Settings(
                        name = name.text.toString().trim().ifEmpty { s.name }, mode = mode, allowShell = shell.isChecked,
                        allowFiles = files.isChecked, allowClipboard = clipboard.isChecked, relay = relay.text.toString().trim(),
                    )
                    if (mode == "unattended" && s.mode != "unattended") {
                        AlertDialog.Builder(this@MainActivity)
                            .setTitle("Allow unattended control?")
                            .setMessage("Your host will be able to see and use this device without asking you each time. You can always tap Stop in the notification.")
                            .setPositiveButton("Allow unattended") { _, _ -> rt.agent.updateSettings(next); render() }
                            .setNegativeButton("Cancel", null)
                            .show()
                    } else {
                        rt.agent.updateSettings(next)
                        render()
                    }
                }
            }

            Ui.heading(this, "Folders the host may use")
            Ui.card(this) {
                Ui.text(this, "App files — ${rt.appFilesDir.absolutePath}", muted = true)
                for (f in rt.folders.list()) {
                    Ui.row(this) {
                        val t = Ui.text(this, "${f.label} — /saf/${f.id}")
                        Ui.weighted(t)
                        Ui.button(this, "Remove", danger = true) {
                            rt.folders.remove(f.id)
                            rt.refreshRoots()
                            render()
                        }.layoutParams = LinearLayout.LayoutParams(LinearLayout.LayoutParams.WRAP_CONTENT, LinearLayout.LayoutParams.WRAP_CONTENT)
                    }
                }
                Ui.button(this, "Add a folder…") {
                    startActivityForResult(Intent(Intent.ACTION_OPEN_DOCUMENT_TREE).addFlags(Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION), PICK_FOLDER)
                }
            }

            Ui.heading(this, "Activity")
            Ui.card(this) {
                for (e in rt.audit.tail(5)) Ui.text(this, ActivityLogActivity.line(e), muted = true, size = 12f)
                Ui.button(this, "Open the activity log") { startActivity(Intent(this@MainActivity, ActivityLogActivity::class.java)) }
            }

            if (rt.store.pairing() != null) {
                Ui.heading(this, "Pairing")
                Ui.card(this) {
                    Ui.text(this, "Paired with ${rt.store.pairing()?.hostName ?: "a host"}", muted = true)
                    Ui.button(this, "Unpair this device", danger = true) {
                        AlertDialog.Builder(this@MainActivity)
                            .setTitle("Unpair?")
                            .setMessage("The host can no longer reach this device until you pair again.")
                            .setPositiveButton("Unpair") { _, _ -> rt.unpair(); render() }
                            .setNegativeButton("Cancel", null)
                            .show()
                    }
                }
            }
            Ui.text(this, "Version ${BuildConfigCompat.versionName(context)} · not distributed through Google Play", muted = true, size = 12f)
        }
    }

    private fun statusLine(): String {
        val st = rt.connection.value
        return when (st.phase) {
            "online" -> "Online — connected to ${st.hostName ?: "your host"}"
            "connecting" -> "Connecting to ${st.hostName ?: "your host"}…"
            "offline" -> "Offline — retrying"
            "unpaired" -> "Not paired yet"
            "removed" -> "This device was removed in the app"
            "disabled" -> "Remote devices is turned off on the host"
            "rejected" -> "The host refused this device"
            "host_disconnected" -> st.detail ?: "Disconnected by ${st.hostName ?: "your host"}"
            else -> st.phase
        }
    }

    /** Guided onboarding: each step opens the exact system screen and says what to tap. */
    private fun setupChecklist(parent: LinearLayout) {
        val a11y = rt.accessibilityEnabled()
        val notif = rt.notificationsAllowed()
        val battery = rt.batteryUnrestricted()
        if (a11y && notif && battery) return
        Ui.heading(parent, "Finish setup")
        Ui.card(parent) {
            if (!a11y) {
                if (Build.VERSION.SDK_INT >= 33) {
                    Ui.text(this, "1. Allow restricted settings. Android blocks accessibility for apps installed outside Google Play until you allow it: open App info, tap ⋮ (top right) → \"Allow restricted settings\", confirm with your PIN. If you do not see the menu, try step 2 first — Android shows it after one blocked attempt.")
                    Ui.button(this, "Open App info") {
                        startActivity(Intent(AndroidSettings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:$packageName")))
                    }
                }
                Ui.text(this, "${if (Build.VERSION.SDK_INT >= 33) "2" else "1"}. Turn on \"${getString(R.string.accessibility_label)}\" in Accessibility → Installed apps (or Downloaded apps). This lets the host tap, swipe, read the screen and take screenshots — only during sessions you allow.")
                Ui.button(this, "Open Accessibility settings") { startActivity(Intent(AndroidSettings.ACTION_ACCESSIBILITY_SETTINGS)) }
            }
            if (!notif) {
                Ui.text(this, "Allow notifications so you can see when the device is controlled and tap Stop, and answer control requests.")
                Ui.button(this, "Allow notifications") {
                    if (Build.VERSION.SDK_INT >= 33) requestPermissions(arrayOf(android.Manifest.permission.POST_NOTIFICATIONS), ASK_NOTIFICATIONS)
                }
            }
            if (!battery) {
                Ui.text(this, "Let the agent run in the background so the host can reach this device while the screen is off.")
                Ui.button(this, "Allow background use") {
                    @Suppress("BatteryLife")
                    startActivity(Intent(AndroidSettings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS, Uri.parse("package:$packageName")))
                }
            }
        }
    }

    @Deprecated("Activity result API of the platform Activity")
    override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
        @Suppress("DEPRECATION")
        super.onActivityResult(requestCode, resultCode, data)
        if (requestCode == PICK_FOLDER && resultCode == RESULT_OK) {
            data?.data?.let {
                rt.folders.add(it)
                rt.refreshRoots()
                rt.agent.ownerAudit("folder_added", it.toString().take(200))
            }
            render()
        }
    }

    override fun onRequestPermissionsResult(requestCode: Int, permissions: Array<out String>, grantResults: IntArray) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults)
        render()
    }
}
