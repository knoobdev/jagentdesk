package dev.jagentdesk.deviceagent.core.agent

import dev.jagentdesk.deviceagent.core.wire.ErrorCode
import dev.jagentdesk.deviceagent.core.wire.jsonOf
import dev.jagentdesk.deviceagent.core.wire.wireError
import kotlinx.serialization.json.JsonObject

/** Physical pixels of the controlled display; input coordinates use this space. */
data class Screen(val width: Int, val height: Int, val scale: Double? = null) {
    fun toJson(): JsonObject = if (scale != null) jsonOf("width" to width, "height" to height, "scale" to scale)
    else jsonOf("width" to width, "height" to height)
}

data class Rect(val x: Int, val y: Int, val width: Int, val height: Int)

/** A JPEG and the device pixels it covers. */
class Shot(
    val jpeg: ByteArray,
    val width: Int,
    val height: Int,
    val sourceX: Int,
    val sourceY: Int,
    val sourceWidth: Int,
    val sourceHeight: Int,
)

data class DeviceInfo(
    val name: String,
    val platform: String,
    val formFactor: String,
    val osVersion: String,
    val arch: String?,
    val model: String?,
    val agentVersion: String,
) {
    fun toJson(): JsonObject = jsonOf(
        "name" to name.take(64).ifBlank { "Android device" },
        "platform" to platform,
        "formFactor" to formFactor,
        "osVersion" to osVersion.take(64),
        "arch" to arch?.take(32),
        "model" to model?.take(64),
        "agentVersion" to agentVersion.take(32),
    ).let { o -> JsonObject(o.filterValues { it !is kotlinx.serialization.json.JsonNull }) }
}

/**
 * What the device can do. The Android app implements it with an AccessibilityService,
 * MediaProjection and intents; tests use a fake. Every method throws
 * [dev.jagentdesk.deviceagent.core.wire.WireException] with a protocol error code on failure.
 */
interface DeviceBackend {
    fun info(): DeviceInfo
    fun screen(): Screen?
    fun capabilities(): List<String>
    fun status(): JsonObject?

    /** [region] is in device pixels; the result is scaled so its longest edge is ≤ [maxEdge]. */
    suspend fun screenshot(maxEdge: Int, region: Rect?, quality: Int): Shot

    /** One `device.input` action (the JSON of DeviceInputActionSchema), coordinates in device pixels. */
    suspend fun input(action: JsonObject)

    /** Flattened nodes (DeviceUiNodeSchema JSON) and whether the list was cut at [maxNodes]. */
    suspend fun uiTree(filter: String?, maxNodes: Int): Pair<List<JsonObject>, Boolean>

    suspend fun open(app: String?, url: String?)

    suspend fun button(name: String)

    /** A viewer started watching: the backend may start a faster capture (MediaProjection). */
    suspend fun liveStarted(streamId: String) {}

    /** A frame for a live stream; defaults to a screenshot. */
    suspend fun liveFrame(streamId: String, maxEdge: Int, quality: Int): Shot = screenshot(maxEdge, null, quality)

    fun liveStopped(streamId: String) {}

    /** H.264 encoders for device.hello `features.videoEncoders` (DeviceVideoEncoderSchema JSON). */
    fun videoEncoders(): List<JsonObject> = emptyList()

    /**
     * Starts an H.264 encoder fed by the screen for a live stream: coded size ≤ [maxEdge] (even),
     * [fps] at most, starting at [kbps]. null = cannot encode here; the stream uses JPEG.
     */
    suspend fun openVideo(streamId: String, maxEdge: Int, fps: Double, kbps: Int): dev.jagentdesk.deviceagent.core.video.VideoEncoderSession? = null

    /** Whether [readClipboard]/[writeClipboard]/[watchClipboard] work (features.clipboardText). */
    fun clipboardText(): Boolean = false

    suspend fun readClipboard(): String? = wireError(ErrorCode.NOT_SUPPORTED, "the clipboard is not available")

    suspend fun writeClipboard(text: String): Unit = wireError(ErrorCode.NOT_SUPPORTED, "the clipboard is not available")

    /** Calls [onChange] with the new text whenever the clipboard changes, until closed. */
    fun watchClipboard(onChange: (String) -> Unit): AutoCloseable? = null
}

/** What the owner sees when a host asks for control. */
data class ConsentRequest(
    val sessionId: String,
    val host: String,
    val agentTitle: String?,
    val target: String?,
    val scopes: List<String>,
    val timeoutMs: Long,
)

class ConsentAnswer(val granted: Boolean, val scopes: List<String>)

/** Asks the owner on the device. Cancelled (coroutine) when the daemon stops waiting or Stop is pressed. */
fun interface Prompter {
    suspend fun ask(req: ConsentRequest): ConsentAnswer
}

/** The persistent notification / status screen. */
interface Indicator {
    fun setControlled(active: Boolean, who: String?)
    fun setConnection(state: ConnectionState)
}

/** What the owner sees about the link to the host. */
data class ConnectionState(
    val phase: String, // unpaired | connecting | online | offline | removed | rejected | disabled
    val hostName: String? = null,
    val detail: String? = null,
    val sinceMs: Long = System.currentTimeMillis(),
)
