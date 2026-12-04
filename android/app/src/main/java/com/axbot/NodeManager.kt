package com.axbot

import android.content.Context
import android.util.Log
import java.io.File
import java.io.FileOutputStream

object NodeManager {
    private const val TAG = "NodeManager"
    private var process: Process? = null

    fun start(context: Context, scriptName: String, port: Int): Boolean {
        try {
            val nodeFile = extractNode(context) ?: return false
            val scriptDir = extractAssets(context) ?: return false

            val cmd = arrayOf(
                nodeFile.absolutePath,
                File(scriptDir, scriptName).absolutePath,
                "--port", port.toString(),
                "--android"
            )

            val pb = ProcessBuilder(*cmd)
                .directory(scriptDir)
                .redirectErrorStream(true)

            pb.environment()["HOME"] = context.filesDir.absolutePath
            pb.environment()["NODE_PATH"] = File(scriptDir, "node_modules").absolutePath

            process = pb.start()
            Log.d(TAG, "Node.js started on port $port")

            Thread {
                process?.inputStream?.bufferedReader()?.forEachLine {
                    Log.d(TAG, "NODE: $it")
                }
            }.start()

            return true
        } catch (e: Exception) {
            Log.e(TAG, "Failed to start Node.js", e)
            return false
        }
    }

    fun stop() {
        process?.destroy()
        process = null
    }

    private fun extractNode(context: Context): File? {
        val abi = android.os.Build.SUPPORTED_ABIS.firstOrNull {
            it == "arm64-v8a" || it == "armeabi-v7a" || it == "x86_64"
        } ?: "arm64-v8a"

        val nodeFile = File(context.filesDir, "node")
        val assetName = "node/$abi/node"

        return try {
            context.assets.open(assetName).use { input ->
                FileOutputStream(nodeFile).use { output ->
                    input.copyTo(output)
                }
            }
            // chmod 755 — critical on Android
            nodeFile.setExecutable(true, false)
            nodeFile.setReadable(true, false)
            Log.d(TAG, "Node binary extracted: ${nodeFile.absolutePath}, executable=${nodeFile.canExecute()}")
            nodeFile
        } catch (e: Exception) {
            Log.e(TAG, "Failed to extract node binary: ${e.message}")
            null
        }
    }

    private fun extractAssets(context: Context): File? {
        val destDir = File(context.filesDir, "nodejs-project")
        destDir.mkdirs()

        return try {
            copyAssetFolder(context, "nodejs-assets", destDir)
            Log.d(TAG, "Assets extracted to: ${destDir.absolutePath}")
            destDir
        } catch (e: Exception) {
            Log.e(TAG, "Failed to extract assets: ${e.message}")
            null
        }
    }

    private fun copyAssetFolder(context: Context, assetPath: String, destDir: File) {
        val children = context.assets.list(assetPath)
        if (children == null || children.isEmpty()) {
            // it's a file — destDir IS the destination file path
            if (!destDir.exists() || destDir.length() == 0L) {
                destDir.parentFile?.mkdirs()
                try {
                    context.assets.open(assetPath).use { input ->
                        FileOutputStream(destDir).use { output ->
                            input.copyTo(output)
                        }
                    }
                } catch (e: Exception) {
                    Log.w(TAG, "Skip $assetPath: ${e.message}")
                }
            }
            return
        }
        // it's a directory
        destDir.mkdirs()
        for (child in children) {
            copyAssetFolder(
                context,
                "$assetPath/$child",
                File(destDir, child)
            )
        }
    }
}
