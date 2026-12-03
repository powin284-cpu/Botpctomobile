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
            val scriptFile = extractAssets(context) ?: return false

            val cmd = arrayOf(
                nodeFile.absolutePath,
                File(scriptFile, scriptName).absolutePath,
                "--port", port.toString(),
                "--android"
            )

            val pb = ProcessBuilder(*cmd)
                .directory(scriptFile)
                .redirectErrorStream(true)

            pb.environment()["HOME"] = context.filesDir.absolutePath
            pb.environment()["NODE_PATH"] = File(scriptFile, "node_modules").absolutePath

            process = pb.start()
            Log.d(TAG, "Node.js started on port $port")

            // Log output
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
        val versionFile = File(context.filesDir, "node.version")
        val assetName = "node/$abi/node"

        try {
            val assetVersion = context.assets.open("node/$abi/version").bufferedReader().readText().trim()
            if (nodeFile.exists() && versionFile.exists() && versionFile.readText().trim() == assetVersion) {
                return nodeFile
            }
        } catch (e: Exception) {
            // no version file in assets, extract anyway
        }

        return try {
            context.assets.open(assetName).use { input ->
                FileOutputStream(nodeFile).use { output ->
                    input.copyTo(output)
                }
            }
            nodeFile.setExecutable(true)
            versionFile.writeText(System.currentTimeMillis().toString())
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
            destDir
        } catch (e: Exception) {
            Log.e(TAG, "Failed to extract assets: ${e.message}")
            null
        }
    }

    private fun copyAssetFolder(context: Context, assetPath: String, destDir: File) {
        val assets = context.assets.list(assetPath) ?: return
        if (assets.isEmpty()) {
            // it's a file
            val destFile = destDir
            if (!destFile.exists() || destFile.length() == 0L) {
                context.assets.open(assetPath).use { input ->
                    FileOutputStream(destFile).use { output ->
                        input.copyTo(output)
                    }
                }
            }
            return
        }
        destDir.mkdirs()
        for (asset in assets) {
            copyAssetFolder(
                context,
                "$assetPath/$asset",
                File(destDir, asset)
            )
        }
    }
}
