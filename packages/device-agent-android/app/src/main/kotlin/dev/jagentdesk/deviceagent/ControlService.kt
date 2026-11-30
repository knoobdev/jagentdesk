package dev.jagentdesk.deviceagent

import android.accessibilityservice.AccessibilityService
import android.accessibilityservice.GestureDescription
import android.graphics.Bitmap
import android.graphics.Path
import android.os.Build
import android.os.Bundle
import android.view.Display
import android.view.accessibility.AccessibilityEvent
import android.view.accessibility.AccessibilityNodeInfo
import android.view.accessibility.AccessibilityWindowInfo
import androidx.annotation.RequiresApi
import dev.jagentdesk.deviceagent.core.wire.ErrorCode
import dev.jagentdesk.deviceagent.core.wire.WireException
import kotlinx.coroutines.suspendCancellableCoroutine
import java.util.concurrent.Executors
import kotlin.coroutines.resume
import kotlin.coroutines.resumeWithException

/**
 * The owner enables this in Settings → Accessibility. It is the only way an app may tap, swipe,
 * read other apps' screens and take screenshots on Android; it does nothing unless the owner
 * granted a session (see Agent). Commands reach it through [AndroidBackend].
 */
class ControlService : AccessibilityService() {
    companion object {
        @Volatile
        var instance: ControlService? = null
            private set

        val isRunning: Boolean get() = instance != null
    }

    private val screenshotExecutor = Executors.newSingleThreadExecutor()

    override fun onServiceConnected() {
        super.onServiceConnected()
        instance = this
        App.runtime(this).onAccessibilityChanged()
    }

    override fun onUnbind(intent: android.content.Intent?): Boolean {
        instance = null
        App.runtime(this).onAccessibilityChanged()
        return super.onUnbind(intent)
    }

    override fun onDestroy() {
        instance = null
        screenshotExecutor.shutdown()
        super.onDestroy()
    }

    override fun onAccessibilityEvent(event: AccessibilityEvent?) {}

    override fun onInterrupt() {}

    // ── gestures ──────────────────────────────────────────────────────────

    suspend fun gesture(g: GestureDescription) = suspendCancellableCoroutine { cont ->
        val ok = dispatchGesture(g, object : GestureResultCallback() {
            override fun onCompleted(gestureDescription: GestureDescription?) {
                if (cont.isActive) cont.resume(Unit)
            }

            override fun onCancelled(gestureDescription: GestureDescription?) {
                if (cont.isActive) cont.resumeWithException(WireException(ErrorCode.CANCELLED, "the system cancelled the gesture"))
            }
        }, null)
        if (!ok && cont.isActive) cont.resumeWithException(WireException(ErrorCode.INTERNAL, "the system refused the gesture"))
    }

    suspend fun tap(x: Float, y: Float, durationMs: Long = 60) {
        val p = Path().apply { moveTo(x, y) }
        gesture(GestureDescription.Builder().addStroke(GestureDescription.StrokeDescription(p, 0, durationMs)).build())
    }

    suspend fun swipe(fx: Float, fy: Float, tx: Float, ty: Float, durationMs: Long) {
        val p = Path().apply {
            moveTo(fx, fy)
            lineTo(tx, ty)
        }
        gesture(GestureDescription.Builder().addStroke(GestureDescription.StrokeDescription(p, 0, durationMs.coerceIn(30, 10_000))).build())
    }

    /** Press, hold so the target picks it up as a drag, then move. */
    suspend fun drag(fx: Float, fy: Float, tx: Float, ty: Float, durationMs: Long) {
        val hold = Path().apply { moveTo(fx, fy) }
        val first = GestureDescription.StrokeDescription(hold, 0, 600, true)
        val move = Path().apply {
            moveTo(fx, fy)
            lineTo(tx, ty)
        }
        val second = first.continueStroke(move, 0, durationMs.coerceIn(100, 10_000), false)
        gesture(GestureDescription.Builder().addStroke(first).build())
        gesture(GestureDescription.Builder().addStroke(second).build())
    }

    fun global(action: Int): Boolean = performGlobalAction(action)

    // ── windows / nodes ───────────────────────────────────────────────────

    /** Roots of the windows on screen, top-most first (the app, dialogs, the keyboard, system bars). */
    fun roots(): List<AccessibilityNodeInfo> {
        val out = ArrayList<AccessibilityNodeInfo>()
        try {
            val ws = windows.filter { it.type != AccessibilityWindowInfo.TYPE_ACCESSIBILITY_OVERLAY }.sortedByDescending { it.layer }
            for (w in ws) w.root?.let { out.add(it) }
        } catch (_: Exception) {
        }
        if (out.isEmpty()) rootInActiveWindow?.let { out.add(it) }
        return out
    }

    fun focusedInput(): AccessibilityNodeInfo? =
        findFocus(AccessibilityNodeInfo.FOCUS_INPUT) ?: rootInActiveWindow?.findFocus(AccessibilityNodeInfo.FOCUS_INPUT)

    // ── screenshots (Android 11+) ─────────────────────────────────────────

    @RequiresApi(Build.VERSION_CODES.R)
    suspend fun capture(): Bitmap = suspendCancellableCoroutine { cont ->
        takeScreenshot(Display.DEFAULT_DISPLAY, screenshotExecutor, object : TakeScreenshotCallback {
            override fun onSuccess(result: ScreenshotResult) {
                val hw = result.hardwareBuffer
                try {
                    val wrapped = Bitmap.wrapHardwareBuffer(hw, result.colorSpace)
                    val soft = wrapped?.copy(Bitmap.Config.ARGB_8888, false)
                    wrapped?.recycle()
                    if (soft == null) {
                        if (cont.isActive) cont.resumeWithException(WireException(ErrorCode.SCREEN_UNAVAILABLE, "the screenshot could not be read"))
                    } else if (cont.isActive) {
                        cont.resume(soft)
                    } else {
                        soft.recycle()
                    }
                } finally {
                    hw.close()
                }
            }

            override fun onFailure(errorCode: Int) {
                if (cont.isActive) cont.resumeWithException(ScreenshotFailure(errorCode))
            }
        })
    }

    class ScreenshotFailure(val code: Int) : Exception("takeScreenshot failed ($code)")

    // ── text ──────────────────────────────────────────────────────────────

    fun setText(node: AccessibilityNodeInfo, text: String): Boolean {
        val args = Bundle().apply { putCharSequence(AccessibilityNodeInfo.ACTION_ARGUMENT_SET_TEXT_CHARSEQUENCE, text) }
        return node.performAction(AccessibilityNodeInfo.ACTION_SET_TEXT, args)
    }

    fun setSelection(node: AccessibilityNodeInfo, start: Int, end: Int): Boolean {
        val args = Bundle().apply {
            putInt(AccessibilityNodeInfo.ACTION_ARGUMENT_SELECTION_START_INT, start)
            putInt(AccessibilityNodeInfo.ACTION_ARGUMENT_SELECTION_END_INT, end)
        }
        return node.performAction(AccessibilityNodeInfo.ACTION_SET_SELECTION, args)
    }
}
