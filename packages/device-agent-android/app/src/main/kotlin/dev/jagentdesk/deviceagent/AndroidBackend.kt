package dev.jagentdesk.deviceagent

import android.accessibilityservice.AccessibilityService
import android.app.KeyguardManager
import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.PackageManager
import android.graphics.Bitmap
import android.graphics.Point
import android.media.AudioManager
import android.net.ConnectivityManager
import android.net.NetworkCapabilities
import android.net.Uri
import android.os.BatteryManager
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.provider.Settings as AndroidSettings
import android.view.WindowManager
import dev.jagentdesk.deviceagent.core.agent.DeviceBackend
import dev.jagentdesk.deviceagent.core.agent.DeviceInfo
import dev.jagentdesk.deviceagent.core.agent.Rect
import dev.jagentdesk.deviceagent.core.agent.Screen
import dev.jagentdesk.deviceagent.core.agent.Shot
import dev.jagentdesk.deviceagent.core.video.VideoEncoderSession
import dev.jagentdesk.deviceagent.core.wire.ErrorCode
import dev.jagentdesk.deviceagent.core.wire.WireException
import dev.jagentdesk.deviceagent.core.wire.jsonOf
import dev.jagentdesk.deviceagent.core.wire.num
import dev.jagentdesk.deviceagent.core.wire.obj
import dev.jagentdesk.deviceagent.core.wire.str
import dev.jagentdesk.deviceagent.core.wire.strings
import dev.jagentdesk.deviceagent.core.wire.wireError
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.JsonObject
import java.io.ByteArrayOutputStream

/**
 * The Android side of every device command: gestures, global actions and the window tree through
 * [ControlService], screenshots through takeScreenshot (11+) or a MediaProjection the owner allowed
 * ([Projection]), apps and links through intents.
 */
class AndroidBackend(private val context: Context, private val runtime: AgentRuntime) : DeviceBackend {
    private val projection get() = runtime.projection

    /** The accessibility service; when it is enabled but rebinding (app update, a test harness) wait briefly. */
    private suspend fun service(): ControlService {
        ControlService.instance?.let { return it }
        if (runtime.accessibilityEnabled()) {
            repeat(50) {
                delay(100)
                ControlService.instance?.let { return it }
            }
        }
        wireError(ErrorCode.SCREEN_UNAVAILABLE, "The JAgentDesk accessibility service is off on the device. The owner must turn it on in Settings → Accessibility.")
    }

    override fun info(): DeviceInfo {
        val sw = context.resources.configuration.smallestScreenWidthDp
        return DeviceInfo(
            name = runtime.agent.settings.name,
            platform = "android",
            formFactor = if (sw >= 600) "tablet" else "phone",
            osVersion = "${Build.VERSION.RELEASE} (API ${Build.VERSION.SDK_INT})",
            arch = Build.SUPPORTED_ABIS.firstOrNull(),
            model = "${Build.MANUFACTURER} ${Build.MODEL}".trim(),
            agentVersion = BuildConfigCompat.versionName(context),
        )
    }

    override fun screen(): Screen? {
        val wm = context.getSystemService(Context.WINDOW_SERVICE) as WindowManager
        return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            val b = wm.maximumWindowMetrics.bounds
            Screen(b.width(), b.height(), context.resources.displayMetrics.density.toDouble())
        } else {
            val p = Point()
            @Suppress("DEPRECATION")
            wm.defaultDisplay.getRealSize(p)
            Screen(p.x, p.y, context.resources.displayMetrics.density.toDouble())
        }
    }

    override fun capabilities(): List<String> {
        val caps = mutableListOf<String>()
        val canShoot = Build.VERSION.SDK_INT >= Build.VERSION_CODES.R || projection.active
        // Below Android 11 screenshots need a screen-capture grant, asked for on demand.
        caps += listOf("screen", "live")
        if (!canShoot && !ControlService.isRunning) caps.remove("live")
        caps += listOf("input", "touch", "a11y_tree", "open", "buttons", "wait_for")
        return caps
    }

    override fun status(): JsonObject? {
        val bat = context.registerReceiver(null, IntentFilter(Intent.ACTION_BATTERY_CHANGED))
        val level = bat?.let {
            val l = it.getIntExtra(BatteryManager.EXTRA_LEVEL, -1)
            val s = it.getIntExtra(BatteryManager.EXTRA_SCALE, 100)
            if (l >= 0 && s > 0) (l * 100 / s) else null
        }
        val plugged = (bat?.getIntExtra(BatteryManager.EXTRA_PLUGGED, 0) ?: 0) != 0
        val cm = context.getSystemService(ConnectivityManager::class.java)
        val caps = cm?.getNetworkCapabilities(cm.activeNetwork)
        val network = when {
            caps == null -> "unknown"
            caps.hasTransport(NetworkCapabilities.TRANSPORT_WIFI) -> "wifi"
            caps.hasTransport(NetworkCapabilities.TRANSPORT_CELLULAR) -> "cellular"
            caps.hasTransport(NetworkCapabilities.TRANSPORT_ETHERNET) -> "ethernet"
            else -> "unknown"
        }
        val locked = context.getSystemService(KeyguardManager::class.java)?.isKeyguardLocked ?: false
        return jsonOf(
            "battery" to level?.let { jsonOf("level" to it, "charging" to plugged) },
            "network" to network,
            "locked" to locked,
        ).let { o -> JsonObject(o.filterValues { it !is kotlinx.serialization.json.JsonNull }) }
    }

    // ── screenshots ───────────────────────────────────────────────────────

    override suspend fun screenshot(maxEdge: Int, region: Rect?, quality: Int): Shot = withContext(Dispatchers.Default) {
        val full = grab()
        encode(full, maxEdge, region, quality)
    }

    private suspend fun grab(): Bitmap {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R && ControlService.isRunning) {
            var lastError: Exception? = null
            repeat(4) {
                try {
                    return service().capture()
                } catch (e: ControlService.ScreenshotFailure) {
                    lastError = e
                    when (e.code) {
                        // ERROR_TAKE_SCREENSHOT_INTERVAL_TIME_SHORT: the system allows ~3 per second.
                        AccessibilityService.ERROR_TAKE_SCREENSHOT_INTERVAL_TIME_SHORT -> delay(350)
                        AccessibilityService.ERROR_TAKE_SCREENSHOT_SECURE_WINDOW ->
                            wireError(ErrorCode.SCREEN_UNAVAILABLE, "The app on screen blocks screenshots (secure window).")
                        else -> delay(200)
                    }
                }
            }
            if (projection.active) projection.frame()?.let { return it }
            wireError(ErrorCode.SCREEN_UNAVAILABLE, "The screenshot failed: ${lastError?.message}")
        }
        // Android 8–10 (or the accessibility service off): a screen-capture grant from the owner.
        projection.frame()?.let { return it }
        if (!projection.request(waitMs = 30_000)) {
            wireError(ErrorCode.SCREEN_UNAVAILABLE, "Screen capture is not allowed on the device. The owner must accept the screen-capture prompt.")
        }
        return projection.frame() ?: wireError(ErrorCode.SCREEN_UNAVAILABLE, "No screen frame yet")
    }

    private fun encode(full: Bitmap, maxEdge: Int, region: Rect?, quality: Int): Shot {
        var sx = 0
        var sy = 0
        var sw = full.width
        var sh = full.height
        var src = full
        if (region != null) {
            sx = region.x.coerceIn(0, full.width - 1)
            sy = region.y.coerceIn(0, full.height - 1)
            sw = region.width.coerceIn(1, full.width - sx)
            sh = region.height.coerceIn(1, full.height - sy)
            src = Bitmap.createBitmap(full, sx, sy, sw, sh)
        }
        val scale = minOf(1.0, maxEdge.toDouble() / maxOf(sw, sh))
        val w = maxOf(1, Math.round(sw * scale).toInt())
        val h = maxOf(1, Math.round(sh * scale).toInt())
        val scaled = if (w != sw || h != sh) Bitmap.createScaledBitmap(src, w, h, true) else src
        val out = ByteArrayOutputStream(w * h / 4)
        scaled.compress(Bitmap.CompressFormat.JPEG, quality, out)
        if (scaled !== src) scaled.recycle()
        if (src !== full) src.recycle()
        full.recycle()
        // Screen pixels may differ from the bitmap in a rotation race; report what the bitmap covers.
        return Shot(out.toByteArray(), w, h, sx, sy, sw, sh)
    }

    override suspend fun liveStarted(streamId: String) {
        projection.liveStarted(streamId)
    }

    override suspend fun liveFrame(streamId: String, maxEdge: Int, quality: Int): Shot = withContext(Dispatchers.Default) {
        val frame = projection.frame() ?: grab()
        encode(frame, maxEdge, null, quality)
    }

    override fun liveStopped(streamId: String) {
        projection.liveStopped(streamId)
    }

    // ── H.264 (ADR-0076) ──────────────────────────────────────────────────

    private val encoders by lazy { MediaCodecVideo.probe() }

    override fun videoEncoders(): List<JsonObject> = encoders

    /**
     * MediaCodec fed by the projection. The codec starts now (so the start response can say
     * h264); frames flow once the owner has accepted the screen-capture prompt that liveStarted
     * shows.
     */
    override suspend fun openVideo(streamId: String, maxEdge: Int, fps: Double, kbps: Int): VideoEncoderSession? {
        if (encoders.isEmpty()) return null
        val scr = screen() ?: return null
        val session = withContext(Dispatchers.IO) {
            MediaCodecVideo.open(scr.width, scr.height, maxEdge, fps, kbps) { s -> projection.detachEncoder(s.surface) }
        }
        projection.attachEncoder(session.surface, session.width, session.height)
        return session
    }

    // ── clipboard (ADR-0076 §2) ───────────────────────────────────────────
    // Android 10+ lets only the focused app or the default IME read the clipboard: reading from the
    // background returns nothing and change listeners stay silent until JAgentDesk is in front (or
    // its keyboard is the active one). Writing works from the background.

    private val main = Handler(Looper.getMainLooper())
    private val clipboard: ClipboardManager? get() = context.getSystemService(ClipboardManager::class.java)

    override fun clipboardText(): Boolean = true

    override suspend fun readClipboard(): String? = withContext(Dispatchers.Main) {
        val cm = clipboard ?: wireError(ErrorCode.NOT_SUPPORTED, "the clipboard is not available")
        val clip = cm.primaryClip ?: return@withContext null
        if (clip.itemCount == 0) return@withContext null
        clip.getItemAt(0).coerceToText(context)?.toString()
    }

    override suspend fun writeClipboard(text: String) = withContext(Dispatchers.Main) {
        val cm = clipboard ?: wireError(ErrorCode.NOT_SUPPORTED, "the clipboard is not available")
        cm.setPrimaryClip(ClipData.newPlainText("JAgentDesk", text))
    }

    override fun watchClipboard(onChange: (String) -> Unit): AutoCloseable? {
        val cm = clipboard ?: return null
        val listener = ClipboardManager.OnPrimaryClipChangedListener {
            val text = try {
                cm.primaryClip?.takeIf { it.itemCount > 0 }?.getItemAt(0)?.coerceToText(context)?.toString()
            } catch (e: SecurityException) {
                null
            }
            if (!text.isNullOrEmpty()) onChange(text)
        }
        main.post { cm.addPrimaryClipChangedListener(listener) }
        return AutoCloseable { main.post { cm.removePrimaryClipChangedListener(listener) } }
    }

    // ── input ─────────────────────────────────────────────────────────────

    override suspend fun input(action: JsonObject) {
        val s = service()
        val scr = screen()
        fun pt(o: JsonObject?, what: String): Pair<Float, Float> {
            val x = o?.num("x") ?: wireError(ErrorCode.BAD_REQUEST, "$what needs x")
            val y = o.num("y") ?: wireError(ErrorCode.BAD_REQUEST, "$what needs y")
            if (scr != null && (x < 0 || y < 0 || x >= scr.width || y >= scr.height)) {
                wireError(ErrorCode.BAD_REQUEST, "point ${x.toInt()},${y.toInt()} is outside the ${scr.width}x${scr.height} screen")
            }
            return x.toFloat() to y.toFloat()
        }
        val duration = (action.num("durationMs") ?: 0.0).toLong()
        when (action.str("kind")) {
            "tap" -> pt(action, "tap").let { (x, y) -> s.tap(x, y) }
            "click" -> {
                val (x, y) = pt(action, "click")
                if (action.str("button") == "right") {
                    s.tap(x, y, 700) // a long press is the touch equivalent of a context click
                } else {
                    val count = (action.num("count") ?: 1.0).toInt().coerceIn(1, 3)
                    repeat(count) { i ->
                        if (i > 0) delay(90)
                        s.tap(x, y)
                    }
                }
            }
            "long_press" -> pt(action, "long_press").let { (x, y) -> s.tap(x, y, duration.coerceIn(100, 10_000)) }
            "swipe" -> {
                val (fx, fy) = pt(action.obj("from"), "from")
                val (tx, ty) = pt(action.obj("to"), "to")
                s.swipe(fx, fy, tx, ty, if (duration <= 0) 300 else duration)
            }
            "drag" -> {
                val (fx, fy) = pt(action.obj("from"), "from")
                val (tx, ty) = pt(action.obj("to"), "to")
                s.drag(fx, fy, tx, ty, if (duration <= 0) 500 else duration)
            }
            "scroll" -> {
                val (x, y) = pt(action, "scroll")
                val h = scr?.height ?: 2000
                val w = scr?.width ?: 1000
                val dy = action.num("dy") ?: 0.0
                val dx = action.num("dx") ?: 0.0
                // One wheel notch ≈ 8 % of the screen; content scrolls down when the finger moves up.
                val ty = (y - dy * h * 0.08).toFloat().coerceIn(1f, h - 2f)
                val tx = (x - dx * w * 0.08).toFloat().coerceIn(1f, w - 2f)
                s.swipe(x, y, tx, ty, 350)
            }
            "move" -> wireError(ErrorCode.NOT_SUPPORTED, "A touch screen has no pointer to move; use tap or swipe")
            "type" -> Typing.type(s, runtime, action.str("text") ?: "")
            "key" -> Typing.keys(s, action.strings("keys"))
            else -> wireError(ErrorCode.BAD_REQUEST, "unknown input kind \"${action.str("kind")}\"")
        }
    }

    // ── UI tree ───────────────────────────────────────────────────────────

    override suspend fun uiTree(filter: String?, maxNodes: Int): Pair<List<JsonObject>, Boolean> = withContext(Dispatchers.Default) {
        UiTree.flatten(service().roots(), filter, maxNodes)
    }

    // ── apps, links, buttons ──────────────────────────────────────────────

    override suspend fun open(app: String?, url: String?) {
        val ctx: Context = ControlService.instance ?: context
        val intent = when {
            url != null -> {
                val uri = Uri.parse(url)
                if (uri.scheme.isNullOrEmpty()) wireError(ErrorCode.BAD_REQUEST, "url needs a scheme such as https://")
                Intent(Intent.ACTION_VIEW, uri)
            }
            else -> launchIntentFor(app!!) ?: wireError(ErrorCode.NOT_FOUND, "No app called \"$app\" on this device")
        }
        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        try {
            withContext(Dispatchers.Main) { ctx.startActivity(intent) }
        } catch (e: android.content.ActivityNotFoundException) {
            wireError(ErrorCode.NOT_FOUND, "Nothing on this device opens $url")
        }
    }

    private fun launchIntentFor(app: String): Intent? {
        val pm = context.packageManager
        pm.getLaunchIntentForPackage(app)?.let { return it }
        val q = app.trim()
        val main = Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER)
        val entries = if (Build.VERSION.SDK_INT >= 33) {
            pm.queryIntentActivities(main, PackageManager.ResolveInfoFlags.of(0))
        } else {
            @Suppress("DEPRECATION")
            pm.queryIntentActivities(main, 0)
        }
        val labelled = entries.map { it to it.loadLabel(pm).toString() }
        val hit = labelled.firstOrNull { it.second.equals(q, ignoreCase = true) }
            ?: labelled.firstOrNull { it.second.contains(q, ignoreCase = true) }
            ?: labelled.firstOrNull { it.first.activityInfo.packageName.equals(q, ignoreCase = true) }
        if (hit != null) {
            val ai = hit.first.activityInfo
            return Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER).setClassName(ai.packageName, ai.name)
        }
        if (q.equals("settings", ignoreCase = true)) return Intent(AndroidSettings.ACTION_SETTINGS)
        return null
    }

    override suspend fun button(name: String) {
        val s = service()
        val ok = when (name) {
            "home" -> s.global(AccessibilityService.GLOBAL_ACTION_HOME)
            "back" -> s.global(AccessibilityService.GLOBAL_ACTION_BACK)
            "recents" -> s.global(AccessibilityService.GLOBAL_ACTION_RECENTS)
            "lock" -> if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) s.global(AccessibilityService.GLOBAL_ACTION_LOCK_SCREEN)
            else wireError(ErrorCode.NOT_SUPPORTED, "Locking the screen needs Android 9 or later")
            "power" -> s.global(AccessibilityService.GLOBAL_ACTION_POWER_DIALOG)
            "volume_up", "volume_down" -> {
                val am = context.getSystemService(AudioManager::class.java)
                am.adjustStreamVolume(
                    AudioManager.STREAM_MUSIC,
                    if (name == "volume_up") AudioManager.ADJUST_RAISE else AudioManager.ADJUST_LOWER,
                    AudioManager.FLAG_SHOW_UI,
                )
                true
            }
            else -> wireError(ErrorCode.BAD_REQUEST, "unknown button \"$name\"")
        }
        if (!ok) throw WireException(ErrorCode.INTERNAL, "The system refused the $name button")
    }
}
