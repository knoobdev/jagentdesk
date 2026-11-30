package dev.jagentdesk.deviceagent

import android.app.Activity
import android.content.Context
import android.content.Intent
import android.graphics.Bitmap
import android.graphics.PixelFormat
import android.hardware.display.DisplayManager
import android.hardware.display.VirtualDisplay
import android.media.ImageReader
import android.media.projection.MediaProjection
import android.media.projection.MediaProjectionManager
import android.os.Build
import android.os.Handler
import android.view.Surface
import android.os.HandlerThread
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.launch
import kotlinx.coroutines.withTimeoutOrNull
import java.util.concurrent.ConcurrentHashMap

/**
 * MediaProjection screen capture, used for the live view (up to 4 fps) and for screenshots on
 * Android 8–10, where accessibility cannot take screenshots. Android asks the owner every time
 * (Android 14+ allows one capture session per consent and shows a status-bar chip; 15 QPR1 stops
 * it when the screen locks). The capture stops when the last live viewer leaves.
 */
class Projection(private val context: Context, private val runtime: AgentRuntime) {
    private val lock = Any()
    private var projection: MediaProjection? = null
    private var display: VirtualDisplay? = null
    private var reader: ImageReader? = null
    private var thread: HandlerThread? = null
    private var pending: CompletableDeferred<Boolean>? = null
    private val viewers = ConcurrentHashMap.newKeySet<String>()
    private var handler: Handler? = null
    private var fullW = 0
    private var fullH = 0
    private var dpi = 0

    /** The H.264 encoder's input while video runs (ADR-0076); its own display below Android 14. */
    private class EncoderTarget(val surface: Surface, val w: Int, val h: Int) {
        var display: VirtualDisplay? = null
    }

    private var encoder: EncoderTarget? = null

    val active: Boolean get() = synchronized(lock) { projection != null }

    /** Shows the system screen-capture prompt on the device and waits for the owner. */
    suspend fun request(waitMs: Long): Boolean {
        if (active) return true
        val d = synchronized(lock) {
            pending ?: CompletableDeferred<Boolean>().also { pending = it }
        }
        val launcher: Context = ControlService.instance ?: context
        launcher.startActivity(Intent(launcher, ScreenCaptureActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
        val ok = withTimeoutOrNull(waitMs) { d.await() } ?: false
        synchronized(lock) { if (pending === d) pending = null }
        return ok && active
    }

    /** From [ScreenCaptureActivity]. */
    fun onResult(resultCode: Int, data: Intent?) {
        val d = synchronized(lock) { pending.also { pending = null } }
        if (resultCode != Activity.RESULT_OK || data == null) {
            runtime.agent.ownerAudit("screen_capture_declined", "")
            d?.complete(false)
            return
        }
        // Android 14+: the foreground service must hold the mediaProjection type before getMediaProjection.
        AgentService.setProjecting(context, true)
        val mpm = context.getSystemService(MediaProjectionManager::class.java)
        val mp = try {
            mpm.getMediaProjection(resultCode, data)
        } catch (e: Exception) {
            null
        }
        if (mp == null) {
            AgentService.setProjecting(context, false)
            d?.complete(false)
            return
        }
        val t = HandlerThread("jad-capture").also { it.start() }
        val handler = Handler(t.looper)
        mp.registerCallback(object : MediaProjection.Callback() {
            override fun onStop() {
                release(fromCallback = true)
            }
        }, handler)
        val metrics = context.resources.displayMetrics
        val screen = runtime.backend.screen()
        val w = screen?.width ?: metrics.widthPixels
        val h = screen?.height ?: metrics.heightPixels
        val r = ImageReader.newInstance(w, h, PixelFormat.RGBA_8888, 2)
        val vd = mp.createVirtualDisplay("jagentdesk-live", w, h, metrics.densityDpi, DisplayManager.VIRTUAL_DISPLAY_FLAG_AUTO_MIRROR, r.surface, null, handler)
        synchronized(lock) {
            projection = mp
            reader = r
            display = vd
            thread = t
            this.handler = handler
            fullW = w
            fullH = h
            dpi = metrics.densityDpi
            applyEncoderLocked()
        }
        runtime.agent.ownerAudit("screen_capture_started", "")
        d?.complete(true)
    }

    /** The newest captured frame, or null when not capturing / no frame yet. */
    fun frame(): Bitmap? {
        val r = synchronized(lock) { reader } ?: return null
        val image = try {
            r.acquireLatestImage()
        } catch (e: Exception) {
            null
        } ?: return lastFrame?.let { it.copy(it.config ?: Bitmap.Config.ARGB_8888, false) }
        image.use {
            val plane = it.planes[0]
            val pixelStride = plane.pixelStride
            val rowPadding = plane.rowStride - pixelStride * it.width
            val padded = Bitmap.createBitmap(it.width + rowPadding / pixelStride, it.height, Bitmap.Config.ARGB_8888)
            padded.copyPixelsFromBuffer(plane.buffer)
            val bmp = if (rowPadding == 0) padded else Bitmap.createBitmap(padded, 0, 0, it.width, it.height).also { padded.recycle() }
            lastFrame?.recycle()
            lastFrame = bmp.copy(Bitmap.Config.ARGB_8888, false)
            return bmp
        }
    }

    @Volatile
    private var lastFrame: Bitmap? = null

    /**
     * Mirrors the screen into an encoder's input Surface at [w]×[h]. Works before the owner has
     * granted capture: the surface is connected when the projection starts.
     */
    fun attachEncoder(surface: Surface, w: Int, h: Int) {
        synchronized(lock) {
            encoder?.let { detachLocked(it) }
            encoder = EncoderTarget(surface, w, h)
            applyEncoderLocked()
        }
    }

    fun detachEncoder(surface: Surface) {
        synchronized(lock) {
            val e = encoder ?: return
            if (e.surface !== surface) return
            detachLocked(e)
            encoder = null
        }
    }

    private fun applyEncoderLocked() {
        val e = encoder ?: return
        val mp = projection ?: return
        if (Build.VERSION.SDK_INT >= 34) {
            // Android 14+ allows one VirtualDisplay per MediaProjection: point it at the encoder.
            // Screenshots there come from the accessibility service, not from this display.
            display?.resize(e.w, e.h, dpi)
            display?.surface = e.surface
        } else if (e.display == null) {
            e.display = mp.createVirtualDisplay("jagentdesk-video", e.w, e.h, dpi, DisplayManager.VIRTUAL_DISPLAY_FLAG_AUTO_MIRROR, e.surface, null, handler)
        }
    }

    private fun detachLocked(e: EncoderTarget) {
        val own = e.display
        if (own != null) {
            own.release()
            e.display = null
        } else if (Build.VERSION.SDK_INT >= 34 && projection != null) {
            display?.resize(fullW, fullH, dpi)
            display?.surface = reader?.surface
        }
    }

    fun liveStarted(streamId: String) {
        viewers.add(streamId)
        if (!active) runtime.scope.launch { request(waitMs = 120_000) }
    }

    fun liveStopped(streamId: String) {
        viewers.remove(streamId)
        if (viewers.isEmpty()) release(fromCallback = false)
    }

    fun release(fromCallback: Boolean) {
        val (mp, vd, r, t) = synchronized(lock) {
            encoder?.display?.release()
            encoder?.display = null
            val x = listOf(projection, display, reader, thread)
            projection = null
            display = null
            reader = null
            thread = null
            x
        }
        (vd as VirtualDisplay?)?.release()
        (r as ImageReader?)?.close()
        if (!fromCallback) (mp as MediaProjection?)?.stop()
        (t as HandlerThread?)?.quitSafely()
        lastFrame?.recycle()
        lastFrame = null
        if (mp != null) {
            AgentService.setProjecting(context, false)
            runtime.agent.ownerAudit("screen_capture_stopped", "")
        }
    }
}
