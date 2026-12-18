package mz.datasense.nativemodule

import android.app.usage.NetworkStats
import android.app.usage.NetworkStatsManager
import android.content.Context
import android.content.pm.PackageManager
import android.net.ConnectivityManager

/**
 * Consumo por app e por hora, **separado por rede** (SIM = "mobile", Wi‑Fi = "wifi"), no formato de POST /v1/usage:
 * { hour (início da hora, UTC ms), packageName, label, fgBytes, bgBytes, net, sim }.
 *
 * Porque é assim (medido no emulador, comparando com `dumpsys netstats`):
 * - O Android guarda o consumo **por app** em blocos de 2 h, mas o total **do aparelho** com resolução de 1 h.
 *   Repartir um bloco de 2 h a meio (50/50) coloca o tráfego na hora errada; por isso cada bloco é repartido
 *   pelas suas horas **na proporção do tráfego total do aparelho em cada hora** (só se não houver tráfego
 *   nenhum é que se reparte por igual).
 * - `queryDetails` devolve o estado agregado (STATE_ALL), logo nunca mostra o "primeiro plano". `querySummary`
 *   devolve entradas separadas STATE_DEFAULT / STATE_FOREGROUND, que é o que as Definições do Android usam.
 * - Cada bloco de 2 h alinhado ao UTC é consultado inteiro, por isso não há proporções a meio de blocos:
 *   o total de todas as apps de um bloco é exatamente o que o Android contabilizou.
 *
 * O resultado é determinístico: reenviar o mesmo intervalo substitui (não duplica) os valores no servidor.
 */
internal class HourlyByApp(private val context: Context) {

  private val stats: NetworkStatsManager =
    context.getSystemService(NetworkStatsManager::class.java)
      ?: throw IllegalStateException("NetworkStatsManager indisponível")

  /** `mobileOnly`: não consulta o Wi‑Fi (metade do trabalho) — para quem só usa o consumo móvel (resumo em 2.º plano). */
  fun query(from: Long, to: Long, now: Long = System.currentTimeMillis(), mobileOnly: Boolean = false): List<Map<String, Any?>> {
    val timeline = SimTimeline(context)
    timeline.observe(now, Telephony(context).dataSimSlot())
    val mobile = network(MOBILE, "mobile", from, to, now, timeline)
    return if (mobileOnly) mobile else mobile + network(WIFI, "wifi", from, to, now, null)
  }

  /** Totais do aparelho no período (o que as Definições › Rede mostram), para conciliar com a soma por app. */
  fun deviceTotals(from: Long, to: Long): Map<String, Any?> {
    fun total(type: Int): Double {
      val b = stats.querySummaryForDevice(type, null, from, to) ?: return 0.0
      return (b.rxBytes + b.txBytes).toDouble()
    }
    return mapOf("mobileBytes" to total(MOBILE), "wifiBytes" to total(WIFI))
  }

  private fun network(type: Int, net: String, from: Long, to: Long, now: Long, simAt: SimTimeline?): List<Map<String, Any?>> {
    val first = from - Math.floorMod(from, CHUNK)
    val last = minOf(to, now + CHUNK)
    val out = ArrayList<Map<String, Any?>>()
    val names = HashMap<Int, Pair<String, String>>()
    var c = first
    while (c < last) {
      val perUid = uidBytes(type, c, c + CHUNK)
      if (perUid.isNotEmpty()) {
        val hours = hoursOf(type, c, now)
        for ((uid, v) in perUid) {
          val (pkg, label) = names.getOrPut(uid) { describe(uid) }
          for ((h, share) in hours) {
            if (h < from || h >= to) continue
            val fg = Math.round(v[0] * share)
            val bg = Math.round(v[1] * share)
            if (fg + bg <= 0) continue
            val sim = simAt?.slotAt(h) ?: 0
            out.add(mapOf("hour" to h.toDouble(), "packageName" to pkg, "label" to label, "fgBytes" to fg.toDouble(), "bgBytes" to bg.toDouble(), "net" to net, "sim" to sim))
          }
        }
      }
      c += CHUNK
    }
    return out
  }

  /** (fg, bg) por UID no bloco [start, end). Primeiro plano = STATE_FOREGROUND; o resto conta como 2.º plano. */
  private fun uidBytes(type: Int, start: Long, end: Long): Map<Int, DoubleArray> {
    val acc = HashMap<Int, DoubleArray>()
    stats.querySummary(type, null, start, end).use { ns ->
      val b = NetworkStats.Bucket()
      while (ns.hasNextBucket()) {
        ns.getNextBucket(b)
        val bytes = (b.rxBytes + b.txBytes).toDouble()
        if (bytes <= 0.0) continue
        val row = acc.getOrPut(b.uid) { DoubleArray(2) }
        if (b.state == NetworkStats.Bucket.STATE_FOREGROUND) row[0] += bytes else row[1] += bytes
      }
    }
    return acc
  }

  /**
   * Horas do bloco que já começaram e a fração do bloco que cabe a cada uma:
   * proporcional ao tráfego total do aparelho nessa hora (resolução de 1 h do Android).
   */
  private fun hoursOf(type: Int, start: Long, now: Long): List<Pair<Long, Double>> {
    val hours = (0 until (CHUNK / HOUR).toInt()).map { start + it * HOUR }.filter { it <= now }
    if (hours.isEmpty()) return emptyList()
    val w = hours.map { h ->
      val b = stats.querySummaryForDevice(type, null, h, h + HOUR)
      if (b == null) 0.0 else (b.rxBytes + b.txBytes).toDouble()
    }
    val sum = w.sum()
    return if (sum > 0.0) hours.mapIndexed { i, h -> h to w[i] / sum } else hours.map { it to 1.0 / hours.size }
  }

  private fun describe(uid: Int): Pair<String, String> {
    when (uid) {
      NetworkStats.Bucket.UID_REMOVED -> return "android.removed" to "Apps removidas"
      NetworkStats.Bucket.UID_TETHERING -> return "android.tethering" to "Partilha de Internet (hotspot)"
      SYSTEM_UID -> return "android" to "Sistema Android"
    }
    val pm = context.packageManager
    val pkg = pm.getPackagesForUid(uid)?.firstOrNull() ?: return "uid:$uid" to "Outras apps"
    val label = try {
      pm.getApplicationLabel(pm.getApplicationInfo(pkg, 0)).toString()
    } catch (e: PackageManager.NameNotFoundException) {
      pkg
    }
    return pkg to label
  }

  private companion object {
    const val HOUR = 3_600_000L
    /** Bloco de detalhe por app do Android (alinhado ao UTC). */
    const val CHUNK = 2 * HOUR
    const val SYSTEM_UID = 1000

    @Suppress("DEPRECATION")
    const val MOBILE = ConnectivityManager.TYPE_MOBILE

    @Suppress("DEPRECATION")
    const val WIFI = ConnectivityManager.TYPE_WIFI
  }
}
