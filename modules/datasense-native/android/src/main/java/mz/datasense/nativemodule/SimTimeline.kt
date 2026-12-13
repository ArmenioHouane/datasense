package mz.datasense.nativemodule

import android.content.Context

/**
 * Linha do tempo de "que SIM estava a servir dados". O Android não permite separar o consumo por SIM a apps
 * normais (precisa de permissões privilegiadas), por isso registamos cada mudança de SIM de dados quando a app
 * (ou o trabalho periódico) corre, e marcamos cada hora com o SIM que estava ativo nessa hora.
 * Horas anteriores ao primeiro registo ficam com 0 = desconhecido (em vez de herdarem o SIM de hoje).
 */
internal class SimTimeline(context: Context) {
  private val prefs = context.getSharedPreferences("datasense_sim_timeline", Context.MODE_PRIVATE)

  /** Pares (desde, ranhura) por ordem cronológica. */
  private fun load(): MutableList<Pair<Long, Int>> =
    (prefs.getString(KEY, "") ?: "").split(';').mapNotNull {
      val p = it.split(':')
      if (p.size == 2) (p[0].toLongOrNull() ?: return@mapNotNull null) to (p[1].toIntOrNull() ?: return@mapNotNull null) else null
    }.toMutableList()

  private var entries: MutableList<Pair<Long, Int>> = load()

  /** Regista a ranhura atual se mudou desde o último registo. */
  fun observe(now: Long, slot: Int) {
    if (entries.lastOrNull()?.second == slot) return
    entries.add(now to slot)
    entries = entries.takeLast(MAX).toMutableList()
    prefs.edit().putString(KEY, entries.joinToString(";") { "${it.first}:${it.second}" }).apply()
  }

  /** Ranhura ativa na hora que começa em `hour` (0 se desconhecida). */
  fun slotAt(hour: Long): Int = entries.lastOrNull { it.first <= hour + HOUR }?.second ?: 0

  private companion object {
    const val KEY = "entries"
    const val MAX = 200
    const val HOUR = 3_600_000L
  }
}
