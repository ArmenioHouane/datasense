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
import androidx.work.ExistingPeriodicWorkPolicy
import androidx.work.PeriodicWorkRequestBuilder
import androidx.work.WorkManager
import androidx.work.Worker
import androidx.work.WorkerParameters
import org.json.JSONArray
import java.text.Normalizer
import java.util.Calendar
import java.util.concurrent.TimeUnit

/**
 * Verificação diária (≈ 22:00) das SMS, mesmo com a app fechada. Tudo local: não usa a rede.
 *
 * Só CONTA as SMS novas que parecem ser de uma operadora (ativação ou saldo de pacote); a interpretação
 * completa continua a ser feita pela app, ao ser aberta. Se houver alguma, publica UMA notificação silenciosa
 * (canal de importância baixa, sem som nem vibração) e nunca mais do que uma por dia.
 *
 * O texto das SMS nunca é guardado nem enviado: só ficam contadores em SharedPreferences ("datasense_sms").
 */
internal class SmsNightlyWorker(context: Context, params: WorkerParameters) : Worker(context, params) {

  override fun doWork(): Result {
    val ctx = applicationContext
    val now = System.currentTimeMillis()
    val p = prefs(ctx)
    try {
      if (!p.getBoolean(K_ENABLED, false)) return Result.success()
      if (ctx.checkSelfPermission(Manifest.permission.READ_SMS) != PackageManager.PERMISSION_GRANTED) {
        record(ctx, now, 0, false, "READ_SMS não concedida")
        return Result.success()
      }
      val stored = p.getLong(K_SCANNED, 0L)
      val since = if (stored > 0) maxOf(stored, now - MAX_LOOKBACK) else now - DAY
      val senders = readSenders(p)
      // SmsInbox já só devolve remetentes de operadora; isCandidate volta a verificar (defesa em profundidade).
      val count = SmsInbox(ctx).read(since, 300, senders).count { isCandidate(it, senders) }
      // A próxima verificação só olha para o que chegar a seguir.
      p.edit().putLong(K_SCANNED, now).apply()

      val today = dayKey(now)
      var notified = false
      if (count > 0 && p.getLong(K_NOTIFIED_DAY, -1L) != today) {
        notified = notify(ctx, count)
        if (notified) p.edit().putLong(K_NOTIFIED_DAY, today).apply()
      }
      record(ctx, now, count, notified, null)
    } catch (e: Exception) {
      record(ctx, now, 0, false, e.javaClass.simpleName + ": " + (e.message ?: ""))
    }
    return Result.success() // o próximo ciclo (24 h) tenta de novo; retry com backoff só gastaria bateria
  }

  private fun notify(ctx: Context, count: Int): Boolean {
    if (Build.VERSION.SDK_INT >= 33 && ctx.checkSelfPermission("android.permission.POST_NOTIFICATIONS") != PackageManager.PERMISSION_GRANTED) return false
    val nm = ctx.getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager ?: return false
    if (Build.VERSION.SDK_INT >= 26) {
      val ch = NotificationChannel(CHANNEL, "Pacotes nas SMS", NotificationManager.IMPORTANCE_LOW)
      ch.description = "Aviso diário, sem som, quando há SMS de pacotes ou saldo por confirmar"
      ch.setShowBadge(false)
      nm.createNotificationChannel(ch)
    }
    val launch = ctx.packageManager.getLaunchIntentForPackage(ctx.packageName)?.apply {
      addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP)
    }
    val pi = launch?.let { PendingIntent.getActivity(ctx, 0, it, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE) }
    val icon = ctx.resources.getIdentifier("notification_icon", "drawable", ctx.packageName).takeIf { it != 0 } ?: ctx.applicationInfo.icon
    val b = if (Build.VERSION.SDK_INT >= 26) Notification.Builder(ctx, CHANNEL) else Notification.Builder(ctx)
    val message = if (count == 1) "Há 1 SMS de pacote por confirmar." else "Há $count SMS de pacotes por confirmar."
    b.setSmallIcon(icon)
      .setContentTitle("DataSense")
      .setContentText(message)
      .setAutoCancel(true)
      .setOnlyAlertOnce(true)
      .setCategory(Notification.CATEGORY_STATUS)
    if (pi != null) b.setContentIntent(pi)
    nm.notify(NOTIFICATION_ID, b.build()) // mesmo id: nunca se acumulam notificações
    return true
  }

  companion object {
    private const val PREFS = "datasense_sms"
    private const val K_ENABLED = "enabled"
    private const val K_SENDERS = "senders"
    private const val K_SCANNED = "scannedAt"
    private const val K_NOTIFIED_DAY = "notifiedDay"
    private const val K_STATUS = "status"
    private const val WORK_NAME = "datasense_sms_nightly"
    private const val CHANNEL = "datasense_sms_daily"
    private const val NOTIFICATION_ID = 7201
    private const val HOUR_OF_RUN = 22
    private const val DAY = 24 * 3_600_000L
    private const val MAX_LOOKBACK = 3 * DAY

    private val VOLUME = Regex("\\d[\\d.,]*\\s?(gb|mb|kb|gigas?|megas?)\\b")
    private val TOPIC = Regex("\\b(pacote|dados|internet|netgiro|wftti|bundle|saldo|oferta)\\b")
    private val STRONG = Regex("\\b(ativad[oa]s?|ativaste|ativou|foi ativ|subscri|compraste|comprou|renovad[oa]|renovaste|sucesso|parabens|recebeste)")
    private val BALANCE = Regex("\\b(saldo|restam|resta)\\b")
    private val ADVERT = Regex("\\b(aproveita|compra ja|ativa ja|marca \\*|liga \\*|digita \\*|oferta especial|promocao|so hoje|nao percas|novidade|experimenta)\\b")
    private val MONEY = Regex("\\b(m-?pesa|e-?mola|mkesh|ponto ?24|transferi|levantamento|deposito|pagaste|codigo de|otp|pin)\\b")

    private fun prefs(ctx: Context) = ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE)

    private fun norm(s: String): String =
      Normalizer.normalize(s, Normalizer.Form.NFD).replace(Regex("\\p{M}+"), "").lowercase().replace("activ", "ativ")

    private fun dayKey(now: Long): Long {
      val c = Calendar.getInstance()
      c.timeInMillis = now
      return c.get(Calendar.YEAR) * 1000L + c.get(Calendar.DAY_OF_YEAR)
    }

    private fun readSenders(p: android.content.SharedPreferences): List<String> = try {
      val a = JSONArray(p.getString(K_SENDERS, "[]"))
      (0 until a.length()).map { norm(a.getString(it)).replace(Regex("[^a-z0-9]"), "") }.filter { it.isNotEmpty() }
    } catch (e: Exception) {
      emptyList()
    }

    /** Versão leve de `looksLikeOperatorSms` + palavras de ativação/saldo (a app faz a análise a sério ao abrir). */
    internal fun isCandidate(m: Map<String, Any?>, senders: List<String>): Boolean {
      // Só remetentes de operadora (nome ou código curto); números de telemóvel normais = pessoas, nunca.
      val address = m["sender"] as? String
      if (!OperatorSenders.isOperatorShaped(address)) return false
      val body = norm(m["body"] as? String ?: "")
      if (body.isEmpty() || !VOLUME.containsMatchIn(body)) return false
      val fromOperator = OperatorSenders.isKnown(address, OperatorSenders.known(senders))
      if (!fromOperator && !TOPIC.containsMatchIn(body)) return false
      if (MONEY.containsMatchIn(body)) return false
      val strong = STRONG.containsMatchIn(body)
      if (ADVERT.containsMatchIn(body) && !strong) return false
      return strong || BALANCE.containsMatchIn(body)
    }

    private fun delayToNextRun(now: Long): Long {
      val c = Calendar.getInstance()
      c.timeInMillis = now
      c.set(Calendar.HOUR_OF_DAY, HOUR_OF_RUN)
      c.set(Calendar.MINUTE, 0)
      c.set(Calendar.SECOND, 0)
      c.set(Calendar.MILLISECOND, 0)
      if (c.timeInMillis <= now) c.add(Calendar.DAY_OF_YEAR, 1)
      return c.timeInMillis - now
    }

    private fun record(ctx: Context, now: Long, count: Int, notified: Boolean, error: String?) {
      val o = org.json.JSONObject().put("lastRunAt", now).put("lastCount", count).put("notified", notified)
      o.put("lastError", error ?: org.json.JSONObject.NULL)
      prefs(ctx).edit().putString(K_STATUS, o.toString()).apply()
    }

    /** Ativa a verificação diária. KEEP: reagendar a cada abertura não reinicia o período. */
    fun schedule(context: Context, senders: List<String>) {
      prefs(context).edit().putBoolean(K_ENABLED, true).putString(K_SENDERS, JSONArray(senders).toString()).apply()
      val request = PeriodicWorkRequestBuilder<SmsNightlyWorker>(24, TimeUnit.HOURS)
        .setInitialDelay(delayToNextRun(System.currentTimeMillis()), TimeUnit.MILLISECONDS)
        .build()
      WorkManager.getInstance(context.applicationContext).enqueueUniquePeriodicWork(WORK_NAME, ExistingPeriodicWorkPolicy.KEEP, request)
    }

    fun isEnabled(context: Context): Boolean = prefs(context).getBoolean(K_ENABLED, false)

    /** Repõe o agendamento com os remetentes já guardados (arranque do telemóvel). */
    fun reschedule(context: Context) = schedule(context, readSenders(prefs(context)))

    fun cancel(context: Context) {
      prefs(context).edit().putBoolean(K_ENABLED, false).apply()
      WorkManager.getInstance(context.applicationContext).cancelUniqueWork(WORK_NAME)
    }

    /** A app acabou de ler as SMS: o trabalho noturno só conta o que chegar depois. */
    fun markScanned(context: Context, at: Long) {
      prefs(context).edit().putLong(K_SCANNED, at).apply()
    }

    fun status(context: Context): Map<String, Any?>? {
      val raw = prefs(context).getString(K_STATUS, null) ?: return null
      return try {
        val o = org.json.JSONObject(raw)
        mapOf(
          "lastRunAt" to o.optDouble("lastRunAt", 0.0),
          "lastCount" to o.optInt("lastCount", 0),
          "notified" to o.optBoolean("notified", false),
          "lastError" to (if (o.isNull("lastError")) null else o.optString("lastError")),
        )
      } catch (e: Exception) {
        null
      }
    }
  }
}
