package mz.datasense.nativemodule

import android.app.usage.NetworkStats
import android.app.usage.NetworkStatsManager
import android.content.Context
import android.content.pm.PackageManager
import android.net.ConnectivityManager

/**
 * Consumo móvel por app e por hora, no formato aceite por POST /v1/usage:
 * { hour (início da hora, UTC ms), packageName, label, fgBytes, bgBytes }.
 *
 * O Android guarda o detalhe por UID em blocos de ~2 h; cada bloco é repartido
 * proporcionalmente pelas horas que cobre. O resultado é determinístico, por isso
 * reenviar o mesmo intervalo substitui (não duplica) os valores no servidor.
 */
internal class HourlyByApp(private val context: Context) {

  private val stats: NetworkStatsManager =
    context.getSystemService(NetworkStatsManager::class.java)
      ?: throw IllegalStateException("NetworkStatsManager indisponível")

  fun query(from: Long, to: Long): List<Map<String, Any?>> {
    // (hora, uid) → [fg, bg]
    val acc = HashMap<Long, HashMap<Int, DoubleArray>>()
    stats.queryDetails(MOBILE, null, from, to).use { ns ->
      val b = NetworkStats.Bucket()
      while (ns.hasNextBucket()) {
        ns.getNextBucket(b)
        val bytes = (b.rxBytes + b.txBytes).toDouble()
        if (bytes <= 0.0) continue
        val start = maxOf(b.startTimeStamp, from)
        val end = minOf(maxOf(b.endTimeStamp, b.startTimeStamp + HOUR), to)
        val span = (maxOf(b.endTimeStamp, b.startTimeStamp + HOUR) - b.startTimeStamp).toDouble()
        val fg = b.state == NetworkStats.Bucket.STATE_FOREGROUND
        var h = start - Math.floorMod(start, HOUR)
        while (h < end) {
          val sliceStart = maxOf(h, b.startTimeStamp)
          val sliceEnd = minOf(h + HOUR, b.startTimeStamp + span.toLong())
          if (sliceEnd > sliceStart) {
            val part = bytes * (sliceEnd - sliceStart) / span
            val row = acc.getOrPut(h) { HashMap() }.getOrPut(b.uid) { DoubleArray(2) }
            if (fg) row[0] += part else row[1] += part
          }
          h += HOUR
        }
      }
    }
    val names = HashMap<Int, Pair<String, String>>()
    val out = ArrayList<Map<String, Any?>>()
    for ((hour, byUid) in acc) {
      for ((uid, v) in byUid) {
        val (pkg, label) = names.getOrPut(uid) { describe(uid) }
        out.add(mapOf("hour" to hour.toDouble(), "packageName" to pkg, "label" to label, "fgBytes" to Math.round(v[0]).toDouble(), "bgBytes" to Math.round(v[1]).toDouble()))
      }
    }
    return out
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
    const val SYSTEM_UID = 1000

    @Suppress("DEPRECATION")
    const val MOBILE = ConnectivityManager.TYPE_MOBILE
  }
}
