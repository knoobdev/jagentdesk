package dev.jagentdesk.deviceagent

import android.app.Activity
import android.content.Intent
import android.os.Bundle
import android.text.InputType
import android.view.Gravity
import android.view.inputmethod.EditorInfo
import android.widget.RadioButton
import android.widget.RadioGroup
import com.google.zxing.client.android.Intents
import com.journeyapps.barcodescanner.ScanOptions
import dev.jagentdesk.deviceagent.core.agent.Settings
import dev.jagentdesk.deviceagent.core.wire.PairingOffer
import dev.jagentdesk.deviceagent.core.wire.Wire
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.cancel
import kotlinx.coroutines.launch

/**
 * Pairing (spec 45.1): the owner sets the name and access rules, enters the setup code (or scans
 * the QR / opens the link), compares the 6-digit code with the app, then waits for Approve.
 */
class PairActivity : Activity() {
    private val ui = CoroutineScope(Dispatchers.Main + Job())
    private val rt get() = App.runtime(this)
    private var pairing: Job? = null

    companion object {
        private const val SCAN = 20
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val link = intent?.dataString
        if (link != null && link.startsWith("jagentdesk:")) form(prefillLink = link) else form()
    }

    override fun onNewIntent(intent: Intent?) {
        super.onNewIntent(intent)
        intent?.dataString?.takeIf { it.startsWith("jagentdesk:") }?.let { if (pairing?.isActive != true) form(prefillLink = it) }
    }

    override fun onDestroy() {
        ui.cancel()
        super.onDestroy()
    }

    private fun form(prefillLink: String? = null, error: String? = null) {
        val s = rt.agent.settings
        Ui.page(this) {
            Ui.title(this, "Pair with your JAgentDesk host")
            Ui.text(this, "In JAgentDesk on your computer, open Devices → Add device → Android. It shows a setup code and a QR code.", muted = true)
            error?.let { Ui.text(this, it).setTextColor(getColor(R.color.danger)) }

            Ui.heading(this, "This device")
            Ui.card(this) {
                Ui.text(this, "Device name", muted = true)
                val name = Ui.field(this, "Device name", s.name)
                Ui.text(this, "When your host asks for control", muted = true)
                val group = RadioGroup(context).apply {
                    addView(RadioButton(context).apply { id = 1; text = "Ask me each time" })
                    addView(RadioButton(context).apply { id = 2; text = "Allow unattended" })
                    check(if (s.mode == "unattended") 2 else 1)
                }
                addView(group)
                val shell = Ui.toggle(this, "Allow shell (inside this app's storage)", s.allowShell) {}
                val files = Ui.toggle(this, "Allow file transfer", s.allowFiles) {}

                Ui.heading(this, "Setup code")
                val code = Ui.field(this, "ABCD-EFGH", "", InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_FLAG_CAP_CHARACTERS or InputType.TYPE_TEXT_FLAG_NO_SUGGESTIONS)
                Ui.text(this, "…or paste the pairing link", muted = true)
                val linkField = Ui.field(this, "jagentdesk://device-pair#…", prefillLink ?: "", InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_URI)
                Ui.text(this, "Relay server (empty = the hosted relay)", muted = true)
                val relay = Ui.field(this, "desk-relay.jagents.workers.dev", s.relay, InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_URI)

                fun saveSettings() {
                    rt.agent.updateSettings(
                        s.copy(
                            name = name.text.toString().trim().ifEmpty { s.name },
                            mode = if (group.checkedRadioButtonId == 2) "unattended" else "ask",
                            allowShell = shell.isChecked,
                            allowFiles = files.isChecked,
                            relay = relay.text.toString().trim(),
                        ),
                    )
                }
                fun connect() {
                    saveSettings()
                    val l = linkField.text.toString().trim()
                    val c = code.text.toString().trim()
                    when {
                        l.isNotEmpty() -> start { PairingOffer.parseLink(l) }
                        c.isNotEmpty() -> start { rt.resolveCode(c) }
                        else -> form(error = "Enter the setup code from the app.")
                    }
                }
                // The keyboard's Go key connects from any of the fields.
                for (f in listOf(code, linkField, relay)) {
                    f.imeOptions = EditorInfo.IME_ACTION_GO
                    f.setOnEditorActionListener { _, action, _ ->
                        if (action == EditorInfo.IME_ACTION_GO) connect()
                        action == EditorInfo.IME_ACTION_GO
                    }
                }
                Ui.button(this, "Connect") { connect() }
                Ui.button(this, "Scan the QR code") {
                    saveSettings()
                    val opts = ScanOptions().setDesiredBarcodeFormats(ScanOptions.QR_CODE).setPrompt("Scan the QR code shown in JAgentDesk").setBeepEnabled(false).setOrientationLocked(false)
                    @Suppress("DEPRECATION")
                    startActivityForResult(opts.createScanIntent(this@PairActivity), SCAN)
                }
            }
        }
    }

    @Deprecated("Activity result API of the platform Activity")
    override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
        @Suppress("DEPRECATION")
        super.onActivityResult(requestCode, resultCode, data)
        if (requestCode == SCAN && resultCode == RESULT_OK) {
            val text = data?.getStringExtra(Intents.Scan.RESULT) ?: return
            if (text.startsWith(Wire.PAIRING_LINK_PREFIX)) start { PairingOffer.parseLink(text) } else form(error = "That QR code is not a JAgentDesk pairing code.")
        }
    }

    private fun progress(message: String) {
        Ui.page(this) {
            Ui.title(this, "Pairing")
            Ui.text(this, message)
            Ui.button(this, "Cancel") {
                pairing?.cancel()
                form()
            }
        }
    }

    private fun start(resolve: suspend () -> PairingOffer) {
        pairing?.cancel()
        progress("Connecting to your host…")
        pairing = ui.launch {
            try {
                val offer = resolve()
                val p = rt.pair(offer) { code, host -> compare(code, host) }
                done(p.hostName)
            } catch (e: kotlinx.coroutines.CancellationException) {
                throw e
            } catch (e: Exception) {
                form(error = e.message ?: "Pairing failed")
            }
        }
    }

    /** Shows the code; the owner confirms it is the one in the app. */
    private suspend fun compare(code: String, host: String?): Boolean {
        val d = CompletableDeferred<Boolean>()
        ui.launch {
            Ui.page(this@PairActivity) {
                Ui.title(this, "Compare the code")
                Ui.text(this, "Does ${host ?: "your host"} show this code?", muted = true)
                Ui.text(this, code.substring(0, 3) + " " + code.substring(3), size = 40f).apply {
                    gravity = Gravity.CENTER
                    contentDescription = "Pairing code $code"
                }
                Ui.button(this, "Codes match") {
                    d.complete(true)
                    progress("Waiting for Approve in JAgentDesk…")
                }
                Ui.button(this, "They are different", danger = true) { d.complete(false) }
            }
        }
        return d.await()
    }

    private fun done(host: String?) {
        Ui.page(this) {
            Ui.title(this, "Paired")
            Ui.text(this, "This device is now connected to ${host ?: "your host"}. A notification shows its status; it turns red with Stop while the host controls this device.")
            if (!rt.accessibilityEnabled()) Ui.text(this, "Next: finish setup on the main screen (accessibility) so the host can see and use the screen.", muted = true)
            Ui.button(this, "Done") {
                startActivity(Intent(this@PairActivity, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP))
                finish()
            }
        }
    }
}
