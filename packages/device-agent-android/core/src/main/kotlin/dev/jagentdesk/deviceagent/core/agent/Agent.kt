// The device side of control sessions and commands (docs/remote-devices-protocol.md § Control
// sessions, § Commands). The owner's settings decide; the daemon only asks. Port of the Go agent's
// internal/agent/agent.go.
package dev.jagentdesk.deviceagent.core.agent

import dev.jagentdesk.deviceagent.core.wire.ErrorCode
import dev.jagentdesk.deviceagent.core.wire.Wire
import dev.jagentdesk.deviceagent.core.wire.WireException
import dev.jagentdesk.deviceagent.core.wire.jsonOf
import dev.jagentdesk.deviceagent.core.wire.long
import dev.jagentdesk.deviceagent.core.wire.obj
import dev.jagentdesk.deviceagent.core.wire.response
import dev.jagentdesk.deviceagent.core.wire.str
import dev.jagentdesk.deviceagent.core.wire.strings
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.TimeoutCancellationException
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeout
import kotlinx.serialization.json.JsonObject
import java.util.concurrent.ConcurrentHashMap

/** The live connection to the daemon. */
interface Sink {
    suspend fun sendJson(o: JsonObject)
    suspend fun sendBinary(header: JsonObject, payload: ByteArray, offset: Int = 0, length: Int = payload.size)

    /**
     * A live view frame (ADR-0074 §2): written only when nothing else waits and the socket queue is
     * short, so responses, acks and pings never queue behind frames. Returns when it was handed to
     * the socket.
     */
    suspend fun sendLiveFrame(header: JsonObject, payload: ByteArray) = sendBinary(header, payload)
}

/** Answered with a binary frame (screenshot, shell read) or streamed (pull): no JSON response follows. */
object AlreadyAnswered

class Agent(
    initial: Settings,
    private val scope: CoroutineScope,
    private val audit: AuditLog,
    private val prompter: Prompter,
    private val indicator: Indicator?,
    val commands: Commands,
    private val saveSettings: (Settings) -> Unit,
) {
    private class Session(
        val id: String,
        val target: String?,
        val host: String,
        val agentTitle: String?,
        val agentId: String?,
        val scopes: MutableSet<String>,
        val job: Job,
        var suspendedAtMs: Long = 0,
    )

    private val lock = Any()

    @Volatile
    private var sink: Sink? = null
    private val sessions = LinkedHashMap<String, Session>()
    private val ended = LinkedHashMap<String, String>()
    private val prompts = ConcurrentHashMap<String, Job>()

    @Volatile
    var settings: Settings = initial
        private set

    @Volatile
    var paused = false
        private set
    private val policyListeners = mutableListOf<() -> Unit>()
    private val inputQueue = Channel<suspend () -> Unit>(256)

    init {
        commands.clipboardAllowed = { settings.allowClipboard }
        scope.launch {
            for (f in inputQueue) {
                try {
                    f()
                } catch (e: CancellationException) {
                    throw e
                } catch (_: Exception) {
                }
            }
        }
    }

    fun onPolicyChange(f: () -> Unit) = synchronized(policyListeners) { policyListeners.add(f) }

    private fun firePolicy() = synchronized(policyListeners) { policyListeners.toList() }.forEach { it() }

    /** The wire view of the owner's settings. */
    fun policy(): JsonObject = jsonOf(
        "mode" to settings.mode, "allowShell" to settings.allowShell, "allowFiles" to settings.allowFiles, "paused" to paused,
        "allowClipboard" to settings.allowClipboard,
    )

    /** Owner edits. Turning off shell or files ends that scope for running sessions immediately. */
    fun updateSettings(s: Settings) {
        saveSettings(s)
        val old = settings
        settings = s
        synchronized(lock) {
            for (ss in sessions.values) {
                if (!s.allowShell) ss.scopes.remove("shell")
                if (!s.allowFiles) ss.scopes.remove("files")
            }
        }
        if (!s.allowFiles) commands.files?.stopAll()
        if (!s.allowClipboard) commands.stopClipboardWatches()
        if (old.mode != s.mode || old.allowShell != s.allowShell || old.allowFiles != s.allowFiles || old.allowClipboard != s.allowClipboard) {
            ownerAudit("policy_changed", "mode=${s.mode} shell=${s.allowShell} files=${s.allowFiles} clipboard=${s.allowClipboard}")
        }
        firePolicy()
    }

    /** The live connection; null on disconnect. Sessions survive a drop for [SESSION_RESUME_WINDOW_MS]. */
    fun attach(s: Sink?) {
        sink = s
        val now = System.currentTimeMillis()
        synchronized(lock) {
            for (ss in sessions.values) ss.suspendedAtMs = if (s == null) now else 0
        }
        if (s == null) {
            for ((id, job) in prompts) {
                job.cancel()
                prompts.remove(id)
            }
            scope.launch {
                delay(SESSION_RESUME_WINDOW_MS)
                expireSuspended()
            }
            commands.files?.stopAll()
            commands.stopAllLive()
        }
        commands.shells?.setSink(s)
        refreshIndicator()
    }

    private fun expireSuspended() {
        val now = System.currentTimeMillis()
        val gone = synchronized(lock) {
            val g = sessions.values.filter { it.suspendedAtMs != 0L && now - it.suspendedAtMs >= SESSION_RESUME_WINDOW_MS - 1000 }
            for (ss in g) {
                sessions.remove(ss.id)
                ended[ss.id] = "disconnected"
            }
            g
        }
        gone.forEach { it.job.cancel() }
        if (gone.isNotEmpty()) refreshIndicator()
    }

    private suspend fun send(o: JsonObject) {
        try {
            sink?.sendJson(o)
        } catch (_: Exception) {
        }
    }

    private fun sendAsync(o: JsonObject) {
        scope.launch { send(o) }
    }

    fun ownerAudit(action: String, detail: String) {
        val ts = System.currentTimeMillis()
        audit.append(AuditLog.Entry(op = action, result = "ok", detail = mapOf("detail" to detail), tsMs = ts))
        sendAsync(jsonOf("type" to "device.audit", "tsMs" to ts, "action" to action, "detail" to detail.take(500)))
    }

    private fun refreshIndicator() {
        val (active, who) = synchronized(lock) {
            val first = sessions.values.firstOrNull()
            (sessions.isNotEmpty()) to (first?.agentTitle?.takeIf { it.isNotBlank() } ?: first?.host)
        }
        indicator?.setControlled(active, who)
    }

    /** Who controls the device now (owner UI). */
    fun activeSessions(): List<String> = synchronized(lock) {
        sessions.values.map { (it.agentTitle ?: "") + " @ " + it.host + " (" + it.scopes.joinToString(",") + ")" }
    }

    fun hasSessions(): Boolean = synchronized(lock) { sessions.isNotEmpty() }

    // ── consent ───────────────────────────────────────────────────────────

    fun handleSessionRequest(req: JsonObject) {
        val sessionId = req.str("sessionId") ?: return
        val target = req.str("target")
        val requester = req.obj("requester")
        val host = requester?.str("host") ?: ""
        val agentTitle = requester?.str("agentTitle")
        val agentId = requester?.str("agentId")
        val scopes = req.strings("scopes")
        fun reply(granted: Boolean, sc: List<String>?, reason: String?) = sendAsync(
            jsonOf("type" to "device.session.response", "sessionId" to sessionId, "granted" to granted, "scopes" to sc, "reason" to reason)
                .let { o -> JsonObject(o.filterValues { it !is kotlinx.serialization.json.JsonNull }) },
        )
        val st = settings
        val existing = synchronized(lock) { sessions[sessionId] }
        if (existing != null && !paused && existing.target == target) {
            val already = scopes.filter { it in existing.scopes }
            if (already.isNotEmpty() && already.size == scopes.size) {
                // The daemon re-confirms a session the owner already granted (after a reconnect).
                reply(true, already, null)
                return
            }
        }
        fun auditDecision(result: String, error: String?, extra: Map<String, Any?> = emptyMap()) = audit.append(
            AuditLog.Entry(
                op = "session.request", result = result, sessionId = sessionId, host = host, agent = agentTitle, error = error,
                detail = mapOf("scopes" to scopes, "target" to target) + extra,
            ),
        )
        if (paused) {
            auditDecision("denied", "paused")
            reply(false, null, "paused")
            return
        }
        if (target != null) {
            auditDecision("denied", "unknown target")
            reply(false, null, "not_permitted")
            return
        }
        val allowed = scopes.filter {
            when (it) {
                "screen", "input" -> true
                "shell" -> st.allowShell && commands.shells != null
                "files" -> st.allowFiles
                else -> false
            }
        }
        if (allowed.isEmpty()) {
            auditDecision("denied", "not_permitted")
            reply(false, null, "not_permitted")
            return
        }
        if (st.mode == "unattended") {
            openSession(sessionId, target, host, agentTitle, agentId, allowed)
            auditDecision("ok", null, mapOf("granted" to allowed, "mode" to "unattended"))
            reply(true, allowed, null)
            return
        }
        val timeout = (req.long("timeoutMs") ?: Wire.CONSENT_TIMEOUT_MS).coerceIn(1, Wire.CONSENT_TIMEOUT_MS)
        prompts.remove(sessionId)?.cancel()
        val label = sessionLabel(host, agentTitle, scopes)
        val job = scope.launch {
            val outcome: Pair<ConsentAnswer?, String?> = try {
                withTimeout(timeout) {
                    prompter.ask(ConsentRequest(sessionId, host, agentTitle, target, allowed, timeout))
                } to null
            } catch (e: TimeoutCancellationException) {
                null to "timeout"
            } catch (e: CancellationException) {
                return@launch // disconnected, superseded or Stop: the daemon no longer waits
            } catch (e: Exception) {
                null to "error"
            }
            if (prompts.remove(sessionId) == null) return@launch
            val (answer, failure) = outcome
            val granted = answer?.scopes?.filter { it in allowed } ?: emptyList()
            when {
                failure == "timeout" -> {
                    auditDecision("denied", "timeout")
                    ownerAudit("consent_timeout", label)
                    reply(false, null, "timeout")
                }
                failure != null -> {
                    auditDecision("error", failure)
                    reply(false, null, "declined")
                }
                answer == null || !answer.granted || granted.isEmpty() || paused -> {
                    auditDecision("denied", "declined")
                    ownerAudit("consent_declined", label)
                    reply(false, null, "declined")
                }
                else -> {
                    openSession(sessionId, target, host, agentTitle, agentId, granted)
                    auditDecision("ok", null, mapOf("granted" to granted))
                    ownerAudit("consent_granted", label)
                    reply(true, granted, null)
                }
            }
        }
        prompts[sessionId] = job
    }

    private fun sessionLabel(host: String, agentTitle: String?, scopes: List<String>): String =
        host + (if (!agentTitle.isNullOrBlank()) " / $agentTitle" else "") + " (" + scopes.joinToString(",") + ")"

    private fun openSession(id: String, target: String?, host: String, agentTitle: String?, agentId: String?, scopes: List<String>) {
        val s = Session(id, target, host, agentTitle, agentId, scopes.toMutableSet(), Job())
        synchronized(lock) {
            sessions.put(id, s)?.job?.cancel()
            ended.remove(id)
        }
        refreshIndicator()
    }

    /** device.session.end from the daemon. */
    fun handleSessionEnd(msg: JsonObject) {
        val id = msg.str("sessionId") ?: return
        val reason = msg.str("reason") ?: "ended"
        val s = synchronized(lock) {
            val s = sessions.remove(id)
            ended[id] = reason
            if (ended.size > 1000) ended.remove(ended.keys.first())
            s
        }
        prompts.remove(id)?.cancel()
        if (s != null) {
            s.job.cancel()
            commands.stopLiveForSession(id)
            audit.append(AuditLog.Entry(op = "session.end", result = "ok", sessionId = id, host = s.host, agent = s.agentTitle, detail = mapOf("reason" to reason)))
        }
        refreshIndicator()
    }

    /** The owner's Stop: every session ends now, streams and transfers stop. */
    fun stop(reason: String = "owner_stop") {
        val gone = synchronized(lock) {
            val g = sessions.values.toList()
            for (s in g) ended[s.id] = reason
            sessions.clear()
            g
        }
        for ((id, job) in prompts) {
            job.cancel()
            prompts.remove(id)
        }
        // Live frames stop before the announcement so none follows it, and the daemon learns why
        // before the cancelled commands below answer no_session.
        commands.stopAllLive()
        val s = sink
        scope.launch {
            try {
                s?.sendJson(jsonOf("type" to "device.session.stopped", "sessionId" to null, "reason" to reason))
            } catch (_: Exception) {
            }
            for (ss in gone) ss.job.cancel()
            commands.files?.stopAll()
            if (reason == "owner_stop") ownerAudit("owner_stop", "${gone.size} session(s)")
        }
        refreshIndicator()
    }

    /** "Pause control": refuse new sessions and end the current ones. */
    fun setPaused(p: Boolean) {
        if (paused == p) return
        paused = p
        if (p) {
            stop("paused")
            ownerAudit("paused", "")
        } else {
            ownerAudit("resumed", "")
        }
        firePolicy()
    }

    // ── commands ──────────────────────────────────────────────────────────

    /** Runs one command and sends exactly one response. */
    fun handleRequest(type: String, msg: JsonObject) {
        val requestId = msg.str("requestId") ?: return
        val sessionId = msg.str("sessionId")
        val target = msg.str("target")
        val scopeName = SCOPE_OF[type] ?: return
        val out = sink ?: return
        val s = synchronized(lock) { sessions[sessionId] }
        val op = type.removePrefix("device.").removeSuffix(".request")
        fun fail(e: WireException) {
            audit.append(AuditLog.Entry(op = op, result = "denied", sessionId = sessionId, host = s?.host, agent = s?.agentTitle, error = e.code))
            scope.launch {
                try {
                    out.sendJson(response(type, requestId, null, e))
                } catch (_: Exception) {
                }
            }
        }
        if (s == null || s.target != target) {
            val why = synchronized(lock) { sessionId?.let { ended[it] } }
            fail(WireException(ErrorCode.NO_SESSION, if (why == "owner_stop") "the device owner stopped control" else "no active control session"))
            return
        }
        val st = settings
        if ((scopeName == "shell" && !st.allowShell) || (scopeName == "files" && !st.allowFiles)) {
            fail(WireException(ErrorCode.NOT_PERMITTED, "the device owner turned $scopeName off"))
            return
        }
        if (type.startsWith("device.clipboard.") && !st.allowClipboard) {
            fail(WireException(ErrorCode.NOT_PERMITTED, "the device owner does not share the clipboard"))
            return
        }
        if (synchronized(lock) { scopeName !in s.scopes }) {
            fail(WireException(ErrorCode.NOT_PERMITTED, "the session was not granted $scopeName"))
            return
        }
        val run: suspend () -> Unit = run@{
            val started = System.currentTimeMillis()
            var result: Any? = null
            var error: WireException? = null
            try {
                result = withContext(Job(s.job)) { commands.handle(type, msg, out, s.job, s.id) }
            } catch (e: CancellationException) {
                if (!s.job.isCancelled) throw e
                error = WireException(ErrorCode.NO_SESSION, "the device owner stopped control")
            } catch (e: WireException) {
                error = e
            } catch (e: Exception) {
                error = WireException(ErrorCode.INTERNAL, e.message ?: e.javaClass.simpleName)
            }
            if (s.job.isCancelled && error == null) {
                // Stopped by the owner or ended mid-command: report it as such.
                error = WireException(ErrorCode.NO_SESSION, "the device owner stopped control")
                result = null
            }
            val detail = auditDetail(msg) + ("ms" to (System.currentTimeMillis() - started))
            audit.append(
                AuditLog.Entry(
                    op = op, result = if (error == null) "ok" else "error", sessionId = s.id, host = s.host, agent = s.agentTitle,
                    error = error?.code, detail = detail,
                ),
            )
            if (result === AlreadyAnswered && error == null) return@run
            try {
                out.sendJson(response(type, requestId, result as? JsonObject, error))
            } catch (_: Exception) {
            }
        }
        if (scopeName == "input") {
            // Input actions run in arrival order: "type" then "enter" never swap.
            if (inputQueue.trySend(run).isFailure) fail(WireException(ErrorCode.BUSY, "too many queued input actions"))
            return
        }
        scope.launch { run() }
    }

    companion object {
        const val SESSION_RESUME_WINDOW_MS = 120_000L

        val SCOPE_OF = mapOf(
            "device.screenshot.request" to "screen", "device.live.start.request" to "screen", "device.live.stop.request" to "screen",
            "device.ui_tree.request" to "screen", "device.wait_for.request" to "screen",
            "device.input.request" to "input", "device.open.request" to "input", "device.button.request" to "input",
            "device.shell.start.request" to "shell", "device.shell.input.request" to "shell", "device.shell.resize.request" to "shell",
            "device.shell.kill.request" to "shell", "device.shell.read.request" to "shell", "device.shell.list.request" to "shell",
            "device.file.list.request" to "files", "device.file.stat.request" to "files", "device.file.mkdir.request" to "files",
            "device.file.push.begin.request" to "files", "device.file.push.commit.request" to "files",
            "device.file.pull.begin.request" to "files", "device.file.cancel.request" to "files",
            // ADR-0076 §2: writing the clipboard is input, reading it shows what is on the device.
            "device.clipboard.set.request" to "input", "device.clipboard.get.request" to "screen",
        )

        fun isRequest(type: String) = SCOPE_OF.containsKey(type)

        /** Metadata only — never typed text, file bytes or output. */
        fun auditDetail(msg: JsonObject): Map<String, Any?> {
            val d = LinkedHashMap<String, Any?>()
            msg.obj("action")?.let { a ->
                val kind = a.str("kind")
                d["kind"] = kind
                when (kind) {
                    "click", "move", "scroll", "tap", "long_press" -> {
                        d["x"] = a["x"]; d["y"] = a["y"]
                    }
                    "type" -> d["chars"] = a.str("text")?.codePointCount(0, a.str("text")!!.length)
                    "key" -> d["keys"] = a.strings("keys")
                }
            }
            msg.str("path")?.let { d["path"] = it }
            msg.long("size")?.takeIf { it > 0 }?.let { d["size"] = it }
            msg.str("app")?.let { d["app"] = it }
            msg.str("url")?.let { d["url"] = it }
            msg.str("button")?.let { d["button"] = it }
            msg.str("shellId")?.let { d["shellId"] = it }
            msg.obj("region")?.let { d["region"] = it }
            return d
        }
    }
}
