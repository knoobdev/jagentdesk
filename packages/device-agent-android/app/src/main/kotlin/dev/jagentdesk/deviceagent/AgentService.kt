package dev.jagentdesk.deviceagent

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.graphics.Color
import android.os.Build
import android.os.IBinder
import dev.jagentdesk.deviceagent.core.agent.ConsentRequest

/**
 * The persistent foreground service: keeps the relay link open while the app is in the
 * background, and owns the notification that shows the status, the red "being controlled" state
 * and Stop. Started when the device is paired (app start, boot, after pairing).
 */
class AgentService : Service() {
    companion object {
        const val NOTIFICATION_ID = 1

        @Volatile
        private var projecting = false

        fun start(context: Context) {
            context.startForegroundService(Intent(context, AgentService::class.java))
        }

        fun stop(context: Context) {
            context.stopService(Intent(context, AgentService::class.java))
        }

        /** Adds or drops the mediaProjection type (Android 14+ needs it before getMediaProjection). */
        fun setProjecting(context: Context, on: Boolean) {
            projecting = on
            running?.goForeground() ?: if (on) start(context) else Unit
        }

        @Volatile
        private var running: AgentService? = null

        /** Rebuilds the status notification (connection or control state changed). */
        fun refresh(context: Context) {
            val nm = context.getSystemService(NotificationManager::class.java)
            if (running != null) nm.notify(NOTIFICATION_ID, Notifications.status(context))
        }
    }

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onCreate() {
        super.onCreate()
        Notifications.ensureChannels(this)
        running = this
        goForeground()
        App.runtime(this).startLoop()
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        goForeground()
        return START_STICKY
    }

    fun goForeground() {
        val n = Notifications.status(this)
        if (Build.VERSION.SDK_INT >= 34) {
            var type = ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE
            if (projecting) type = type or ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PROJECTION
            startForeground(NOTIFICATION_ID, n, type)
        } else {
            startForeground(NOTIFICATION_ID, n)
        }
    }

    override fun onDestroy() {
        running = null
        App.runtime(this).stopLoop()
        super.onDestroy()
    }
}

object Notifications {
    const val CHANNEL_STATUS = "status"
    const val CHANNEL_CONTROL = "control"
    const val CHANNEL_CONSENT = "consent"
    private const val CONSENT_BASE_ID = 1000

    fun ensureChannels(context: Context) {
        val nm = context.getSystemService(NotificationManager::class.java)
        nm.createNotificationChannel(
            NotificationChannel(CHANNEL_STATUS, "Connection status", NotificationManager.IMPORTANCE_LOW).apply {
                description = "Shows whether this device is connected to your JAgentDesk host"
                setShowBadge(false)
            },
        )
        nm.createNotificationChannel(
            NotificationChannel(CHANNEL_CONTROL, "Being controlled", NotificationManager.IMPORTANCE_HIGH).apply {
                description = "Shown while a host controls this device, with Stop"
                setShowBadge(false)
                enableVibration(false)
                setSound(null, null)
            },
        )
        nm.createNotificationChannel(
            NotificationChannel(CHANNEL_CONSENT, "Control requests", NotificationManager.IMPORTANCE_HIGH).apply {
                description = "Asks you before a host may control this device"
                lockscreenVisibility = Notification.VISIBILITY_PUBLIC
            },
        )
    }

    private fun pi(context: Context, code: Int, intent: Intent, activity: Boolean = false): PendingIntent {
        val flags = PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        return if (activity) PendingIntent.getActivity(context, code, intent, flags) else PendingIntent.getBroadcast(context, code, intent, flags)
    }

    private fun action(context: Context, code: Int, label: String, action: String, extra: (Intent) -> Unit = {}): Notification.Action {
        val i = Intent(context, ActionReceiver::class.java).setAction(action)
        extra(i)
        return Notification.Action.Builder(null, label, pi(context, code, i)).build()
    }

    fun status(context: Context): Notification {
        val rt = App.runtime(context)
        val st = rt.connection.value
        val who = rt.controlledBy.value
        val open = pi(context, 1, Intent(context, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP), activity = true)
        val controlled = who != null
        val b = Notification.Builder(context, if (controlled) CHANNEL_CONTROL else CHANNEL_STATUS)
            .setSmallIcon(R.drawable.ic_notification)
            .setOngoing(true)
            .setOnlyAlertOnce(!controlled)
            .setContentIntent(open)
            .setShowWhen(false)
            .setCategory(if (controlled) Notification.CATEGORY_STATUS else Notification.CATEGORY_SERVICE)
        if (controlled) {
            b.setContentTitle("Being controlled by $who")
                .setContentText("${st.hostName ?: "Your host"} can see this screen and act on it. Tap Stop to end it now.")
                .setColor(Color.rgb(0xCF, 0x22, 0x2E))
                .setColorized(true)
                .addAction(action(context, 2, "Stop", ActionReceiver.ACTION_STOP))
                .addAction(action(context, 3, "Pause control", ActionReceiver.ACTION_PAUSE))
        } else {
            val text = when (st.phase) {
                "online" -> "Connected to ${st.hostName ?: "your host"}" + if (rt.agent.paused) " · control paused" else ""
                "connecting" -> "Connecting to ${st.hostName ?: "your host"}…"
                "offline" -> "Offline — retrying" + (st.detail?.let { ": $it" } ?: "")
                "unpaired" -> "Not paired. Open the app to pair."
                "removed" -> "Removed in the app. Pair again."
                "disabled" -> "Remote devices is turned off on the host"
                "rejected" -> st.detail ?: "The host refused this device"
                "host_disconnected" -> (st.detail ?: "Disconnected by ${st.hostName ?: "your host"}") + " · open the app to reconnect"
                else -> st.phase
            }
            b.setContentTitle("JAgentDesk Device Agent").setContentText(text)
            if (rt.agent.paused) {
                b.addAction(action(context, 4, "Resume control", ActionReceiver.ACTION_RESUME))
            } else if (st.phase == "online") {
                b.addAction(action(context, 3, "Pause control", ActionReceiver.ACTION_PAUSE))
            }
        }
        return b.build()
    }

    /** Heads-up with Allow/Deny, opening the full consent screen (also on the lock screen). */
    fun showConsent(context: Context, req: ConsentRequest) {
        val id = CONSENT_BASE_ID + (req.sessionId.hashCode() and 0xffff)
        val open = Intent(context, ConsentActivity::class.java).putExtra(ConsentActivity.EXTRA_SESSION, req.sessionId)
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP)
        val full = pi(context, id, open, activity = true)
        val who = req.agentTitle?.takeIf { it.isNotBlank() } ?: "Someone"
        val n = Notification.Builder(context, CHANNEL_CONSENT)
            .setSmallIcon(R.drawable.ic_notification)
            .setContentTitle("Allow $who to control this device?")
            .setContentText("From ${req.host}: ${req.scopes.joinToString(", ") { ConsentActivity.scopeLabel(it) }}")
            .setCategory(Notification.CATEGORY_CALL)
            .setFullScreenIntent(full, true)
            .setContentIntent(full)
            .setAutoCancel(false)
            .setOngoing(true)
            .setTimeoutAfter(req.timeoutMs)
            .addAction(action(context, id + 1, "Deny", ActionReceiver.ACTION_DENY) { it.putExtra(ConsentActivity.EXTRA_SESSION, req.sessionId) })
            .addAction(action(context, id + 2, "Allow", ActionReceiver.ACTION_ALLOW) { it.putExtra(ConsentActivity.EXTRA_SESSION, req.sessionId) })
            .build()
        context.getSystemService(NotificationManager::class.java).notify(id, n)
    }

    fun cancelConsent(context: Context, sessionId: String) {
        context.getSystemService(NotificationManager::class.java).cancel(CONSENT_BASE_ID + (sessionId.hashCode() and 0xffff))
    }
}
