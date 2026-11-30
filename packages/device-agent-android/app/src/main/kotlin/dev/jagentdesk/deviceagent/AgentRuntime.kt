package dev.jagentdesk.deviceagent

import android.app.Application
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import android.provider.Settings as AndroidSettings
import dev.jagentdesk.deviceagent.core.agent.Agent
import dev.jagentdesk.deviceagent.core.agent.AuditLog
import dev.jagentdesk.deviceagent.core.agent.Commands
import dev.jagentdesk.deviceagent.core.agent.ConnectionState
import dev.jagentdesk.deviceagent.core.agent.ConsentAnswer
import dev.jagentdesk.deviceagent.core.agent.ConsentRequest
import dev.jagentdesk.deviceagent.core.agent.FileManager
import dev.jagentdesk.deviceagent.core.agent.Indicator
import dev.jagentdesk.deviceagent.core.agent.LocalRoot
import dev.jagentdesk.deviceagent.core.agent.Pairing
import dev.jagentdesk.deviceagent.core.agent.RootStore
import dev.jagentdesk.deviceagent.core.agent.Settings
import dev.jagentdesk.deviceagent.core.agent.ShellManager
import dev.jagentdesk.deviceagent.core.conn.Client
import dev.jagentdesk.deviceagent.core.conn.HelloSource
import dev.jagentdesk.deviceagent.core.conn.PairUi
import dev.jagentdesk.deviceagent.core.conn.RemovedException
import dev.jagentdesk.deviceagent.core.wire.PairingOffer
import dev.jagentdesk.deviceagent.core.wire.RelayEndpoint
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.launch
import kotlinx.serialization.json.JsonObject
import java.io.File
import java.util.concurrent.ConcurrentHashMap

class App : Application() {
    companion object {
        @Volatile
        private var rt: AgentRuntime? = null

        fun runtime(context: Context): AgentRuntime =
            rt ?: synchronized(this) { rt ?: AgentRuntime(context.applicationContext).also { rt = it } }
    }

    override fun onCreate() {
        super.onCreate()
        Notifications.ensureChannels(this)
        val r = runtime(this)
        if (r.store.pairing() != null) AgentService.start(this)
    }
}

/** One per process: wires the core agent to Android and holds what the screens show. */
class AgentRuntime(val context: Context) {
    val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private val prefs = context.getSharedPreferences("agent", Context.MODE_PRIVATE)
    val store = KeystoreStateStore(File(context.noBackupFilesDir, "state"))
    val audit = AuditLog(File(context.filesDir, "activity.jsonl"))
    val projection = Projection(context, this)
    val folders = SafFolders(context, prefs, File(context.noBackupFilesDir, "saf-spool"))

    /** App-specific storage: /storage/emulated/0/Android/data/<package>/files (also reachable over USB). */
    val appFilesDir: File = (context.getExternalFilesDir(null) ?: File(context.filesDir, "shared")).also { it.mkdirs() }

    val files = FileManager(roots(), File(context.noBackupFilesDir, "spool"), scope)
    val shells = ShellManager(scope)
    val backend = AndroidBackend(context, this)
    val commands = Commands(backend, files, shells, scope)

    val connection = MutableStateFlow(ConnectionState(if (store.pairing() == null) "unpaired" else "connecting"))
    val controlledBy = MutableStateFlow<String?>(null)
    val pendingConsents = MutableStateFlow<List<ConsentRequest>>(emptyList())
    private val answers = ConcurrentHashMap<String, CompletableDeferred<ConsentAnswer>>()

    val agent: Agent = Agent(
        initial = Settings.fromJson(prefs.getString("settings", null), defaultName()),
        scope = scope,
        audit = audit,
        prompter = { req -> askOwner(req) },
        indicator = object : Indicator {
            override fun setControlled(active: Boolean, who: String?) {
                controlledBy.value = if (active) (who ?: "your host") else null
                AgentService.refresh(context)
            }

            override fun setConnection(state: ConnectionState) {}
        },
        commands = commands,
        saveSettings = { s -> prefs.edit().putString("settings", s.toJson().toString()).apply() },
    )

    private val hello = object : HelloSource {
        override fun info(): JsonObject = backend.info().toJson()
        override fun screen(): JsonObject? = backend.screen()?.toJson()
        override fun capabilities(): List<String> = commands.capabilities()
        override fun fileRoots(): List<JsonObject> = files.rootsJson()
        override fun status(): JsonObject? = backend.status()
        override fun features(): JsonObject? = commands.features()
    }

    val client = Client(store, agent, hello, { st ->
        connection.value = st
        AgentService.refresh(context)
    }, log = { android.util.Log.i("JAgentDesk", it) })

    private var runJob: Job? = null

    init {
        agent.onPolicyChange {
            client.sendUpdate(scope)
            AgentService.refresh(context)
        }
    }

    private fun defaultName(): String {
        val n = try {
            AndroidSettings.Global.getString(context.contentResolver, AndroidSettings.Global.DEVICE_NAME)
        } catch (e: Exception) {
            null
        }
        return (n ?: "${Build.MANUFACTURER} ${Build.MODEL}").trim().take(64)
    }

    fun roots(): List<RootStore> = listOf<RootStore>(LocalRoot("app", appFilesDir, "App files")) + folders.roots()

    fun refreshRoots() {
        files.setRoots(roots())
        client.sendUpdate(scope)
    }

    /** Called by [AgentService]: keep the relay link up while paired. */
    @Synchronized
    fun startLoop() {
        if (runJob?.isActive == true) return
        runJob = scope.launch {
            try {
                client.run()
            } catch (e: RemovedException) {
                agent.ownerAudit("removed", "")
            }
            AgentService.refresh(context)
        }
    }

    @Synchronized
    fun stopLoop() {
        runJob?.cancel()
        runJob = null
    }

    fun onAccessibilityChanged() {
        client.sendUpdate(scope)
    }

    // ── consent ───────────────────────────────────────────────────────────

    private suspend fun askOwner(req: ConsentRequest): ConsentAnswer {
        val d = CompletableDeferred<ConsentAnswer>()
        answers[req.sessionId] = d
        pendingConsents.value = pendingConsents.value.filter { it.sessionId != req.sessionId } + req
        try {
            Notifications.showConsent(context, req)
            // An enabled accessibility service may start activities from the background.
            val launcher: Context = ControlService.instance ?: context
            try {
                launcher.startActivity(
                    Intent(launcher, ConsentActivity::class.java)
                        .putExtra(ConsentActivity.EXTRA_SESSION, req.sessionId)
                        .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP),
                )
            } catch (_: Exception) {
                // The heads-up notification still asks.
            }
            return d.await()
        } finally {
            answers.remove(req.sessionId)
            pendingConsents.value = pendingConsents.value.filter { it.sessionId != req.sessionId }
            Notifications.cancelConsent(context, req.sessionId)
        }
    }

    fun answerConsent(sessionId: String, granted: Boolean, scopes: List<String>?) {
        val req = pendingConsents.value.firstOrNull { it.sessionId == sessionId }
        answers[sessionId]?.complete(ConsentAnswer(granted, scopes ?: req?.scopes ?: emptyList()))
    }

    // ── pairing ───────────────────────────────────────────────────────────

    /** The owner's relay setting wins over the address in the offer (a relay known here by another name). */
    fun effectiveOffer(offer: PairingOffer): PairingOffer {
        val setting = agent.settings.relay.trim()
        if (setting.isEmpty()) return offer
        val ep = RelayEndpoint.parseOwnerSetting(setting)
        return offer.copy(relayEndpoint = ep.endpoint, relayUseTls = ep.useTls)
    }

    suspend fun resolveCode(code: String): PairingOffer {
        val link = Client.resolveSetupCode(RelayEndpoint.parseOwnerSetting(agent.settings.relay), code)
        return PairingOffer.parseLink(link)
    }

    suspend fun pair(offer: PairingOffer, ui: PairUi): Pairing {
        stopLoop()
        val p = client.pair(effectiveOffer(offer), ui)
        agent.ownerAudit("paired", p.hostName ?: p.serverId)
        AgentService.start(context)
        startLoop()
        return p
    }

    fun unpair() {
        agent.stop()
        stopLoop()
        store.savePairing(null)
        connection.value = ConnectionState("unpaired")
        agent.ownerAudit("unpaired", "")
        AgentService.stop(context)
    }

    fun accessibilityEnabled(): Boolean {
        if (ControlService.isRunning) return true
        val enabled = AndroidSettings.Secure.getString(context.contentResolver, AndroidSettings.Secure.ENABLED_ACCESSIBILITY_SERVICES) ?: ""
        return enabled.split(':').any { it.startsWith(context.packageName + "/") }
    }

    fun notificationsAllowed(): Boolean =
        Build.VERSION.SDK_INT < 33 || context.checkSelfPermission(android.Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED

    fun batteryUnrestricted(): Boolean =
        context.getSystemService(android.os.PowerManager::class.java).isIgnoringBatteryOptimizations(context.packageName)
}

/** Notification actions (Stop, Pause, consent Allow/Deny). Not exported. */
class ActionReceiver : BroadcastReceiver() {
    companion object {
        const val ACTION_STOP = "dev.jagentdesk.deviceagent.STOP"
        const val ACTION_PAUSE = "dev.jagentdesk.deviceagent.PAUSE"
        const val ACTION_RESUME = "dev.jagentdesk.deviceagent.RESUME"
        const val ACTION_ALLOW = "dev.jagentdesk.deviceagent.ALLOW"
        const val ACTION_DENY = "dev.jagentdesk.deviceagent.DENY"
    }

    override fun onReceive(context: Context, intent: Intent) {
        val rt = App.runtime(context)
        when (intent.action) {
            ACTION_STOP -> rt.agent.stop()
            ACTION_PAUSE -> rt.agent.setPaused(true)
            ACTION_RESUME -> rt.agent.setPaused(false)
            ACTION_ALLOW -> intent.getStringExtra(ConsentActivity.EXTRA_SESSION)?.let { rt.answerConsent(it, true, null) }
            ACTION_DENY -> intent.getStringExtra(ConsentActivity.EXTRA_SESSION)?.let { rt.answerConsent(it, false, emptyList()) }
        }
        AgentService.refresh(context)
    }
}

/** Reconnects after a reboot or an update when paired. */
class BootReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        if (App.runtime(context).store.pairing() != null) AgentService.start(context)
    }
}

object BuildConfigCompat {
    fun versionName(context: Context): String = try {
        context.packageManager.getPackageInfo(context.packageName, 0).versionName ?: "0.0.0"
    } catch (e: Exception) {
        "0.0.0"
    }
}
