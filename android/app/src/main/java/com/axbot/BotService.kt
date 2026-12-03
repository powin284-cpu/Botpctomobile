package com.axbot

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.Service
import android.content.Intent
import android.os.IBinder
import android.util.Log
import androidx.core.app.NotificationCompat

class BotService : Service() {

    companion object {
        const val CHANNEL_ID = "axbot_channel"
        const val NOTIFICATION_ID = 1
        const val TAG = "BotService"
    }

    override fun onCreate() {
        super.onCreate()
        createNotificationChannel()
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        val port = intent?.getIntExtra("port", 3000) ?: 3000
        startForeground(NOTIFICATION_ID, createNotification())

        Thread {
            val ok = NodeManager.start(this, "server.js", port)
            if (!ok) Log.e(TAG, "Node.js failed to start")
        }.start()

        return START_STICKY
    }

    override fun onDestroy() {
        NodeManager.stop()
        super.onDestroy()
    }

    private fun createNotificationChannel() {
        val channel = NotificationChannel(
            CHANNEL_ID,
            "AxBot Service",
            NotificationManager.IMPORTANCE_LOW
        ).apply { description = "AxBot Minecraft Bot Manager running" }
        getSystemService(NotificationManager::class.java).createNotificationChannel(channel)
    }

    private fun createNotification(): Notification {
        return NotificationCompat.Builder(this, CHANNEL_ID)
            .setContentTitle("AxBot")
            .setContentText("Minecraft Bot Manager กำลังทำงาน...")
            .setSmallIcon(android.R.drawable.ic_dialog_info)
            .setPriority(NotificationCompat.PRIORITY_LOW)
            .setOngoing(true)
            .build()
    }

    override fun onBind(intent: Intent?): IBinder? = null
}
