package mz.datasense.nativemodule

import android.Manifest
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import android.net.Uri
import android.provider.Settings
import androidx.work.ExistingPeriodicWorkPolicy
import androidx.work.PeriodicWorkRequestBuilder
import androidx.work.WorkManager
import androidx.work.Worker
import androidx.work.WorkerParameters
import org.json.JSONArray
import org.json.JSONObject
import java.util.Calendar
import java.util.concurrent.TimeUnit

/**
 * Trabalho periódico (15 min, o mínimo do WorkManager) que mede o consumo móvel sem a app aberta e guarda um
 * resumo pequeno em SharedPreferences ("datasense_snapshot", chave "json"):
 * { updatedAt, lastRunAt, lastError, mobileBytesToday, mobileBytesLast24h, topApps:[{pkg,label,bytes}] x5 }.
 *
 * Não usa cursor incremental: consulta sempre as últimas 24 h (HourlyByApp é determinístico e idempotente), o que
 * é mais robusto a execuções falhadas/adiadas pelo sistema. `lastRunAt` faz de cursor informativo.
 *
 * Envio ao servidor: NÃO é feito daqui. O token de sessão vive no SecureStore do JS e expô-lo ao Kotlin alargaria a
 * superfície de ataque; o resumo fica em SharedPreferences e a app sincroniza ao abrir (cursor no JS). Em vez disso o
 * worker avalia NATIVAMENTE o aviso de «saldo baixo» (ver [setLowBalanceWatch]) e mostra a notificação sozinho.
 */
internal class UsageSnapshotWorker(context: Context, params: WorkerParameters) : Worker(context, params) {

  override fun doWork(): Result {
    val ctx = applicationContext
    val now = System.currentTimeMillis()
    try {
      if (!UsageAccess.isGranted(ctx)) {
        record(ctx, now, "Acesso de utilização não concedido")
        return Result.success()
      }
      val from = now - Math.floorMod(now, HOUR) - 24 * HOUR
      // Só móvel: o resumo não usa o Wi‑Fi (HourlyByApp.query já regista o SIM em SimTimeline).
      val rows = HourlyByApp(ctx).query(from, now + HOUR, now, mobileOnly = true)
      val todayStart = startOfToday(now)
      var today = 0.0
      var last24 = 0.0
      val perApp = HashMap<String, Pair<String, Double>>()
      for (r in rows) {
        if (r["net"] != "mobile") continue
        val hour = (r["hour"] as? Double) ?: continue
        val bytes = ((r["fgBytes"] as? Double) ?: 0.0) + ((r["bgBytes"] as? Double) ?: 0.0)
        last24 += bytes
        if (hour >= todayStart) today += bytes
        val pkg = r["packageName"] as? String ?: continue
        val label = r["label"] as? String ?: pkg
        val prev = perApp[pkg]
        perApp[pkg] = label to ((prev?.second ?: 0.0) + bytes)
      }
      val top = JSONArray()
      perApp.entries.sortedByDescending { it.value.second }.take(5).forEach { (pkg, v) ->
        top.put(JSONObject().put("pkg", pkg).put("label", v.first).put("bytes", v.second))
      }
      val pkgRemaining = estimatePackageRemaining(ctx, now)
      val json = JSONObject()
        .put("updatedAt", now)
        .put("lastRunAt", now)
        .put("lastError", JSONObject.NULL)
        .put("mobileBytesToday", today)
        .put("mobileBytesLast24h", last24)
        .put("topApps", top)
      if (pkgRemaining != null) {
        json.put("pkgRemainingBytes", pkgRemaining.first)
        json.put("pkgExpiresAt", pkgRemaining.second)
      }
      prefs(ctx).edit().putString(KEY, json.toString()).apply()
      DataSenseWidgetProvider.updateAll(ctx)
      checkLowBalance(ctx, now, pkgRemaining?.first)
      return Result.success()
    } catch (e: Exception) {
      record(ctx, now, e.javaClass.simpleName + ": " + (e.message ?: ""))
      return Result.success() // o próximo ciclo de 15 min tenta de novo; retry com backoff só gastaria bateria
    }
  }

  private fun startOfToday(now: Long): Double {
    val c = Calendar.getInstance()
    c.timeInMillis = now
    c.set(Calendar.HOUR_OF_DAY, 0)
    c.set(Calendar.MINUTE, 0)
    c.set(Calendar.SECOND, 0)
    c.set(Calendar.MILLISECOND, 0)
    return c.timeInMillis.toDouble()
  }

  /** Devolve (bytesRestantes, expiresAt) se houver pacote ativo vigiado, senão null. */
  private fun estimatePackageRemaining(ctx: Context, now: Long): Pair<Double, Long>? {
    val w = watchPrefs(ctx)
    val baseline = w.getLong(W_AT, 0L)
    val total = w.getFloat(W_TOTAL, 0f).toDouble()
    if (baseline <= 0L || total <= 0.0) return null
    val expires = w.getLong(W_EXPIRES, 0L)
    if (expires in 1..now) return null // pacote já expirou
    val used = HourlyByApp(ctx).deviceTotals(baseline, now)["mobileBytes"] as? Double ?: return null
    val remaining = maxOf(0.0, w.getFloat(W_REMAINING, 0f).toDouble() - used)
    return remaining to expires
  }

  /** Saldo estimado = livre na linha de base − consumo móvel do aparelho desde então; avisa (1×/dia) abaixo do limiar. */
  private fun checkLowBalance(ctx: Context, now: Long, precomputedRemaining: Double?) {
    val w = watchPrefs(ctx)
    val total = w.getFloat(W_TOTAL, 0f).toDouble()
    val remaining = precomputedRemaining ?: return
    if (total <= 0.0) return
    if (w.getLong(W_NOTIFIED, 0L) > now - 24 * HOUR) return
    val pct = w.getFloat(W_PCT, 15f).toDouble()
    if (remaining / total * 100.0 > pct) return
    if (notifyLow(ctx, remaining)) w.edit().putLong(W_NOTIFIED, now).apply()
  }

  private fun notifyLow(ctx: Context, remainingBytes: Double): Boolean {
    if (Build.VERSION.SDK_INT >= 33 && ctx.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) return false
    val nm = ctx.getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager ?: return false
    if (Build.VERSION.SDK_INT >= 26) {
      val ch = NotificationChannel(LOW_CHANNEL, "Saldo de dados baixo", NotificationManager.IMPORTANCE_DEFAULT)
      ch.description = "Aviso quando o saldo do pacote está a acabar"
      nm.createNotificationChannel(ch)
    }
    val launch = ctx.packageManager.getLaunchIntentForPackage(ctx.packageName)?.apply { addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP) }
    val pi = launch?.let { PendingIntent.getActivity(ctx, 0, it, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE) }
    val icon = ctx.resources.getIdentifier("notification_icon", "drawable", ctx.packageName).takeIf { it != 0 } ?: ctx.applicationInfo.icon
    val mb = remainingBytes / 1_048_576.0
    val text = if (mb >= 1024) String.format(java.util.Locale("pt", "PT"), "Restam cerca de %.1f GB de dados.", mb / 1024.0) else String.format(java.util.Locale("pt", "PT"), "Restam cerca de %.0f MB de dados.", mb)
    val b = if (Build.VERSION.SDK_INT >= 26) Notification.Builder(ctx, LOW_CHANNEL) else Notification.Builder(ctx)
    b.setSmallIcon(icon).setContentTitle("Saldo de dados a acabar").setContentText(text).setAutoCancel(true)
    if (pi != null) b.setContentIntent(pi)
    nm.notify(LOW_NOTIFICATION_ID, b.build())
    return true
  }

  /** Mantém o último resumo bom e só atualiza lastRunAt/lastError. */
  private fun record(ctx: Context, now: Long, error: String) {
    val old = try {
      JSONObject(prefs(ctx).getString(KEY, null) ?: "{}")
    } catch (e: Exception) {
      JSONObject()
    }
    old.put("lastRunAt", now).put("lastError", error)
    prefs(ctx).edit().putString(KEY, old.toString()).apply()
  }

  companion object {
    private const val PREFS = "datasense_snapshot"
    private const val KEY = "json"
    private const val KEY_ENABLED = "enabled"
    private const val WORK_NAME = "datasense_usage_snapshot"
    private const val HOUR = 3_600_000L
    private const val WATCH_PREFS = "datasense_lowbalance"
    private const val W_REMAINING = "remaining"
    private const val W_TOTAL = "total"
    private const val W_PCT = "pct"
    private const val W_AT = "at"
    private const val W_EXPIRES = "expires"
    private const val W_NOTIFIED = "notified"
    private const val LOW_CHANNEL = "datasense_low_balance"
    private const val LOW_NOTIFICATION_ID = 7203

    private fun prefs(ctx: Context) = ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
    private fun watchPrefs(ctx: Context) = ctx.getSharedPreferences(WATCH_PREFS, Context.MODE_PRIVATE)

    /** Liga o aviso de saldo baixo em 2.º plano. Os valores são só números (sem texto de SMS nem identificadores). */
    fun setLowBalanceWatch(ctx: Context, remainingBytes: Double, totalBytes: Double, thresholdPct: Double, baselineAt: Long, expiresAt: Long?) {
      watchPrefs(ctx).edit()
        .putFloat(W_REMAINING, remainingBytes.toFloat())
        .putFloat(W_TOTAL, totalBytes.toFloat())
        .putFloat(W_PCT, thresholdPct.toFloat())
        .putLong(W_AT, baselineAt)
        .putLong(W_EXPIRES, expiresAt ?: 0L)
        .putLong(W_NOTIFIED, 0L)
        .apply()
    }

    fun clearLowBalanceWatch(ctx: Context) {
      watchPrefs(ctx).edit().clear().apply()
    }

    /** Usado pelo recetor de arranque: o resumo periódico estava ligado? */
    fun isEnabled(ctx: Context): Boolean = prefs(ctx).getBoolean(KEY_ENABLED, false)

    /** KEEP: reagendar a cada abertura da app não reinicia o período nem duplica o trabalho. Sem constraints (precisamos só de ler estatísticas locais). */
    fun schedule(context: Context) {
      prefs(context).edit().putBoolean(KEY_ENABLED, true).apply()
      val request = PeriodicWorkRequestBuilder<UsageSnapshotWorker>(15, TimeUnit.MINUTES).build()
      WorkManager.getInstance(context.applicationContext)
        .enqueueUniquePeriodicWork(WORK_NAME, ExistingPeriodicWorkPolicy.KEEP, request)
    }

    fun cancel(context: Context) {
      prefs(context).edit().putBoolean(KEY_ENABLED, false).apply()
      WorkManager.getInstance(context.applicationContext).cancelUniqueWork(WORK_NAME)
    }

    /** JSON do último resumo como Map para o JS, ou null se ainda não há. */
    fun snapshot(context: Context): Map<String, Any?>? {
      val raw = prefs(context).getString(KEY, null) ?: return null
      return try {
        val o = JSONObject(raw)
        val apps = ArrayList<Map<String, Any?>>()
        val arr = o.optJSONArray("topApps") ?: JSONArray()
        for (i in 0 until arr.length()) {
          val a = arr.getJSONObject(i)
          apps.add(mapOf("pkg" to a.optString("pkg"), "label" to a.optString("label"), "bytes" to a.optDouble("bytes", 0.0)))
        }
        mapOf(
          "updatedAt" to o.optDouble("updatedAt", 0.0),
          "lastRunAt" to o.optDouble("lastRunAt", 0.0),
          "lastError" to (if (o.isNull("lastError")) null else o.optString("lastError")),
          "mobileBytesToday" to o.optDouble("mobileBytesToday", 0.0),
          "mobileBytesLast24h" to o.optDouble("mobileBytesLast24h", 0.0),
          "topApps" to apps,
        )
      } catch (e: Exception) {
        null
      }
    }

    /**
     * Abre a lista de otimização de bateria (ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS, sem permissão e aceite pela Play Store);
     * se não existir, a página da app nas Definições. Devolve false se nada abriu.
     */
    fun openBatterySettings(context: Context): Boolean {
      val flags = Intent.FLAG_ACTIVITY_NEW_TASK
      try {
        context.startActivity(Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS).addFlags(flags))
        return true
      } catch (e: Exception) {
        // continua
      }
      return try {
        context.startActivity(Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS).setData(Uri.parse("package:" + context.packageName)).addFlags(flags))
        true
      } catch (e: Exception) {
        false
      }
    }
  }
}
