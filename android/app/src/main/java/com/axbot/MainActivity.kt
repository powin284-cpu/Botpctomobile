package com.axbot

import android.content.Intent
import android.os.Bundle
import android.webkit.WebChromeClient
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.appcompat.app.AppCompatActivity
import java.net.HttpURLConnection
import java.net.URL

class MainActivity : AppCompatActivity() {

    private lateinit var webView: WebView
    private val BOT_PORT = 3000

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContentView(R.layout.activity_main)

        val serviceIntent = Intent(this, BotService::class.java)
        serviceIntent.putExtra("port", BOT_PORT)
        startForegroundService(serviceIntent)

        setupWebView()
        waitAndLoad()
    }

    private fun setupWebView() {
        webView = findViewById(R.id.webview)

        webView.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true
            allowFileAccess = true
            allowContentAccess = true
            mixedContentMode = WebSettings.MIXED_CONTENT_ALWAYS_ALLOW
            cacheMode = WebSettings.LOAD_NO_CACHE
            useWideViewPort = true
            loadWithOverviewMode = true
            setSupportZoom(true)
            builtInZoomControls = true
            displayZoomControls = false
            mediaPlaybackRequiresUserGesture = false
        }

        webView.webViewClient = object : WebViewClient() {
            override fun shouldOverrideUrlLoading(view: WebView?, url: String?) = false
        }

        webView.webChromeClient = WebChromeClient()
    }

    private fun waitAndLoad() {
        Thread {
            val url = "http://localhost:$BOT_PORT"
            var ready = false
            // poll up to 30 seconds
            repeat(60) {
                if (ready) return@repeat
                try {
                    val conn = URL(url).openConnection() as HttpURLConnection
                    conn.connectTimeout = 500
                    conn.readTimeout = 500
                    conn.connect()
                    if (conn.responseCode in 200..499) {
                        ready = true
                    }
                    conn.disconnect()
                } catch (_: Exception) {}
                if (!ready) Thread.sleep(500)
            }
            runOnUiThread {
                webView.loadUrl(url)
            }
        }.start()
    }

    override fun onBackPressed() {
        if (webView.canGoBack()) webView.goBack()
        else super.onBackPressed()
    }
}
