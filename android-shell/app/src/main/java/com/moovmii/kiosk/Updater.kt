package com.moovmii.kiosk

import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.pm.PackageInstaller
import android.os.Build
import android.util.Log
import java.io.File
import java.net.HttpURLConnection
import java.net.URL
import kotlin.concurrent.thread

/**
 * Self-update: downloads the latest build of this app through the moovmii
 * server and installs it over the running one.
 *
 * The web app decides when (it knows the latest version and sends
 * moovmii-shell://update?tag=...&versionCode=...). The download goes through
 * app.moovmii.com, not github.com: Android 7's own certificate store does not
 * trust GitHub's certificate.
 *
 * Device Owner tablets install silently. Others get Android's confirm prompt.
 * Android only accepts an update signed with the same key as the installed app.
 */
class Updater(private val context: Context, private val onProgress: (String?) -> Unit) {

    companion object {
        private const val TAG = "moovmiiUpdate"
        private val SAFE_TAG = Regex("^[A-Za-z0-9._-]{1,60}$")
    }

    @Volatile private var running = false

    // Keep the architecture this install already uses.
    private val abi: String get() = if (android.os.Process.is64Bit()) "arm64-v8a" else "armeabi-v7a"

    fun update(tag: String, versionCode: Int) {
        if (running) return
        if (!SAFE_TAG.matches(tag) || versionCode <= BuildConfig.VERSION_CODE) {
            Log.i(TAG, "ignored: tag=$tag versionCode=$versionCode current=${BuildConfig.VERSION_CODE}")
            return
        }
        running = true
        thread(name = "moovmii-update") {
            var apk: File? = null
            try {
                // Always the latest release; the version check below rejects anything not newer.
                val url = "${BuildConfig.UPDATE_BASE_URL}/app-$abi-${BuildConfig.BUILD_TYPE}.apk"
                Log.i(TAG, "downloading $url")
                apk = download(url)
                // Refuse anything that is not a newer build of this app.
                val info = context.packageManager.getPackageArchiveInfo(apk.path, 0)
                @Suppress("DEPRECATION")
                val code = info?.let { if (Build.VERSION.SDK_INT >= 28) it.longVersionCode.toInt() else it.versionCode } ?: 0
                if (info?.packageName != context.packageName || code <= BuildConfig.VERSION_CODE) {
                    throw IllegalStateException("not a newer build: package=${info?.packageName} versionCode=$code")
                }
                onProgress("Installing update…")
                install(apk)
                Log.i(TAG, "install committed (versionCode $code)")
            } catch (e: Exception) {
                Log.w(TAG, "update failed", e)
                onProgress(null)
            } finally {
                apk?.delete()
                running = false
            }
        }
    }

    private fun download(url: String): File {
        val dir = context.getExternalFilesDir(null) ?: context.cacheDir
        val out = File(dir, "update.apk")
        val conn = URL(url).openConnection() as HttpURLConnection
        conn.connectTimeout = 30_000
        conn.readTimeout = 60_000
        conn.instanceFollowRedirects = true
        try {
            if (conn.responseCode != 200) throw IllegalStateException("HTTP ${conn.responseCode}")
            val total = conn.contentLength.toLong()
            if (total > 0 && dir.usableSpace < total * 3) throw IllegalStateException("not enough free space")
            var done = 0L
            var lastPct = -1
            conn.inputStream.use { input ->
                out.outputStream().use { output ->
                    val buf = ByteArray(1 shl 16)
                    while (true) {
                        val n = input.read(buf)
                        if (n < 0) break
                        output.write(buf, 0, n)
                        done += n
                        val pct = if (total > 0) (done * 100 / total).toInt() else -1
                        if (pct != lastPct) {
                            lastPct = pct
                            onProgress(if (pct >= 0) "Downloading update… $pct%" else "Downloading update…")
                        }
                    }
                }
            }
            if (total > 0 && done != total) throw IllegalStateException("incomplete download")
            return out
        } finally {
            conn.disconnect()
        }
    }

    private fun install(apk: File) {
        val installer = context.packageManager.packageInstaller
        val params = PackageInstaller.SessionParams(PackageInstaller.SessionParams.MODE_FULL_INSTALL)
        params.setAppPackageName(context.packageName)
        val sessionId = installer.createSession(params)
        installer.openSession(sessionId).use { session ->
            session.openWrite("moovmii", 0, apk.length()).use { sink ->
                apk.inputStream().use { it.copyTo(sink, 1 shl 16) }
                session.fsync(sink)
            }
            val flags = PendingIntent.FLAG_UPDATE_CURRENT or (if (Build.VERSION.SDK_INT >= 31) PendingIntent.FLAG_MUTABLE else 0)
            val status = PendingIntent.getBroadcast(
                context, sessionId, Intent(context, InstallStatusReceiver::class.java), flags
            )
            session.commit(status.intentSender)
        }
    }
}

/** Install result. Tablets that are not Device Owner must confirm in Android's prompt. */
class InstallStatusReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        val status = intent.getIntExtra(PackageInstaller.EXTRA_STATUS, PackageInstaller.STATUS_FAILURE)
        Log.i("moovmiiUpdate", "install status $status ${intent.getStringExtra(PackageInstaller.EXTRA_STATUS_MESSAGE) ?: ""}")
        if (status == PackageInstaller.STATUS_PENDING_USER_ACTION) {
            @Suppress("DEPRECATION")
            val confirm = intent.getParcelableExtra<Intent>(Intent.EXTRA_INTENT) ?: return
            context.startActivity(confirm.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
        }
    }
}

/** After an update replaces the app, bring the kiosk back up. */
class PackageReplacedReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        if (intent.action != Intent.ACTION_MY_PACKAGE_REPLACED) return
        runCatching {
            context.startActivity(Intent(context, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
        }
    }
}
