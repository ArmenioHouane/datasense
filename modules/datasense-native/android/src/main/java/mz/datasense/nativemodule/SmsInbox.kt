package mz.datasense.nativemodule

import android.Manifest
import android.content.Context
import android.content.pm.PackageManager
import android.net.Uri
import java.text.Normalizer

/**
 * Leitura da caixa de entrada de SMS (só leitura; requer READ_SMS concedida em tempo de execução).
 *
 * PRIVACIDADE: o filtro é feito AQUI, na consulta ao ContentResolver e outra vez linha a linha, antes de qualquer
 * texto chegar ao JS. Só são devolvidas SMS de remetentes de operadora (nome alfanumérico, p. ex. "Vodacom", ou código
 * curto, p. ex. "111"). Mensagens de números de telemóvel normais (conversas pessoais) nunca saem desta classe.
 * O texto devolvido é interpretado no telemóvel pela app e nunca é enviado ao servidor.
 */
internal class SmsInbox(private val context: Context) {

  /** @param senders remetentes conhecidos das operadoras (catálogo); juntam-se aos da lista de omissão. */
  fun read(sinceMs: Long, limit: Int, senders: List<String> = emptyList()): List<Map<String, Any?>> {
    if (context.checkSelfPermission(Manifest.permission.READ_SMS) != PackageManager.PERMISSION_GRANTED) {
      throw SecurityException("READ_SMS não concedida")
    }
    val max = limit.coerceIn(1, 1000)
    val known = OperatorSenders.known(senders)
    val out = ArrayList<Map<String, Any?>>()
    // Pré-filtro em SQL: só códigos curtos (3–6 dígitos) ou remetentes com letras. Números normais (+258 8x…) ficam de fora.
    val cursor = context.contentResolver.query(
      INBOX,
      arrayOf("_id", "address", "body", "date"),
      "date > ? AND ((address NOT GLOB '*[^0-9]*' AND length(address) BETWEEN 3 AND 6) OR address GLOB '*[A-Za-z]*')",
      arrayOf(sinceMs.toString()),
      "date DESC",
    ) ?: return out
    cursor.use { c ->
      val iId = c.getColumnIndex("_id")
      val iAddress = c.getColumnIndex("address")
      val iBody = c.getColumnIndex("body")
      val iDate = c.getColumnIndex("date")
      if (iAddress < 0) return out
      while (c.moveToNext() && out.size < max) {
        val address = c.getString(iAddress)
        // Segunda barreira (o fornecedor pode ignorar o filtro): valida o remetente antes de ler o texto.
        if (!OperatorSenders.isOperatorShaped(address)) continue
        val body = if (iBody >= 0) c.getString(iBody) else null
        if (!OperatorSenders.accepts(address, body, known)) continue
        out.add(
          mapOf(
            "id" to c.getLong(iId).toDouble(),
            "sender" to address,
            "body" to body,
            "date" to c.getLong(iDate).toDouble(),
          ),
        )
      }
    }
    return out
  }

  private companion object {
    // Telephony.Sms.Inbox.CONTENT_URI
    val INBOX: Uri = Uri.parse("content://sms/inbox")
  }
}

/** Regras partilhadas (leitura e verificação noturna) para decidir se um remetente é de operadora. */
internal object OperatorSenders {
  /** Remetentes conhecidos (Vodacom, Movitel, Tmcel); a app junta os do catálogo. */
  private val DEFAULT = listOf("vodacom", "vodacommz", "vm", "vmz", "84100", "111", "movitel", "155", "tmcel", "mcel", "netgiro", "123")

  private val PHONE = Regex("^\\+?(258)?8[2-7]\\d{7}$")
  private val SHORT_CODE = Regex("^\\d{3,6}$")
  private val VOLUME = Regex("\\d[\\d.,]*\\s?(gb|mb|kb|gigas?|megas?)\\b")

  private fun alnum(s: String): String =
    Normalizer.normalize(s, Normalizer.Form.NFD).replace(Regex("\\p{M}+"), "").lowercase().replace(Regex("[^a-z0-9]"), "")

  fun known(extra: List<String>): List<String> =
    (DEFAULT + extra).map { alnum(it) }.filter { it.isNotEmpty() }.distinct()

  /** Forma de remetente de operadora: código curto ou nome com letras. Nunca um número de telemóvel normal. */
  fun isOperatorShaped(address: String?): Boolean {
    val raw = (address ?: "").trim()
    if (raw.isEmpty() || raw.length > 16 || raw.contains('@')) return false
    val compact = raw.replace(Regex("[\\s-]"), "")
    if (PHONE.matches(compact)) return false
    if (SHORT_CODE.matches(compact)) return true
    return raw.any { it.isLetter() }
  }

  fun isKnown(address: String?, known: List<String>): Boolean {
    val s = alnum(address ?: "")
    if (s.isEmpty()) return false
    return known.any { k -> if (k.all { it.isDigit() }) s == k else s.contains(k) }
  }

  /**
   * Remetente conhecido: aceita. Outro remetente com forma de operadora (código curto ou nome): só se o texto trouxer
   * um volume de dados (GB/MB), para não tocar em bancos, serviços e afins.
   */
  fun accepts(address: String?, body: String?, known: List<String>): Boolean {
    if (!isOperatorShaped(address)) return false
    if (isKnown(address, known)) return true
    val text = Normalizer.normalize(body ?: "", Normalizer.Form.NFD).replace(Regex("\\p{M}+"), "").lowercase()
    return VOLUME.containsMatchIn(text)
  }
}
