package mz.datasense.nativemodule

import android.content.Context
import android.content.Intent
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
      SimTimeline(ctx).observe(now, Telephony(ctx).dataSimSlot())
      val from = now - Math.floorMod(now, HOUR) - 24 * HOUR
      val rows = HourlyByApp(ctx).query(from, now + HOUR, now)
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
      val json = JSONObject()
        .put("updatedAt", now)
        .put("lastRunAt", now)
        .put("lastError", JSONObject.NULL)
        .put("mobileBytesToday", today)
        .put("mobileBytesLast24h", last24)
        .put("topApps", top)
      prefs(ctx).edit().putString(KEY, json.toString()).apply()
      DataSenseWidgetProvider.updateAll(ctx)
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
    private const val WORK_NAME = "datasense_usage_snapshot"
    private const val HOUR = 3_600_000L

    private fun prefs(ctx: Context) = ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE)

    /** KEEP: reagendar a cada abertura da app não reinicia o período nem duplica o trabalho. Sem constraints (precisamos só de ler estatísticas locais). */
    fun schedule(context: Context) {
      val request = PeriodicWorkRequestBuilder<UsageSnapshotWorker>(15, TimeUnit.MINUTES).build()
      WorkManager.getInstance(context.applicationContext)
        .enqueueUniquePeriodicWork(WORK_NAME, ExistingPeriodicWorkPolicy.KEEP, request)
    }

    fun cancel(context: Context) {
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
