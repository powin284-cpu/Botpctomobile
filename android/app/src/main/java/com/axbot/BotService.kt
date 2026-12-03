package com.axbot

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.Service
import android.content.Intent
import android.os.IBinder
import android.util.Log
import androidx.core.app.NotificationCompat
import nodejs.mobile.android.NodeMobile

class BotService : Service() {

    companion object {
        const val CHANNEL_ID = "axbot_channel"
        const val NOTIFICATION_ID = 1
        const val TAG = "BotService"
    }

    private var nodeStarted = false

    override fun onCreate() {
        super.onCreate()
        createNotificationChannel()
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        val port = intent?.getIntExtra("port", 3000) ?: 3000

        startForeground(NOTIFICATION_ID, createNotification())

        if (!nodeStarted) {
            startNodeServer(port)
            nodeStarted = true
        }

        return START_STICKY
    }

    private fun startNodeServer(port: Int) {
        try {
            Log.d(TAG, "Starting Node.js server on port $port")

            // nodejs-mobile-android starts node from assets/nodejs-assets/nodejs-project/
            // The entry script is main.js (server.js equivalent)
            NodeMobile.startNodeWithArguments(
                arrayOf(
                    "node",
                    "server.js",
                    "--port", port.toString(),
                    "--android"
                )
            )

            Log.d(TAG, "Node.js server started successfully")
        } catch (e: Exception) {
            Log.e(TAG, "Failed to start Node.js: ${e.message}", e)
        }
    }

    private fun createNotificationChannel() {
        val channel = NotificationChannel(
            CHANNEL_ID,
            "AxBot Service",
            NotificationManager.IMPORTANCE_LOW
        ).apply {
            description = "AxBot Minecraft Bot Manager running"
        }
        val manager = getSystemService(NotificationManager::class.java)
        manager.createNotificationChannel(channel)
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

    override fun onDestroy() {
        super.onDestroy()
        Log.d(TAG, "BotService destroyed")
    }
}
