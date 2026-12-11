package mz.datasense.nativemodule

import android.Manifest
import android.content.Context
import android.content.pm.PackageManager
import android.net.Uri

/**
 * Leitura da caixa de entrada de SMS (só leitura; requer READ_SMS concedida em tempo de execução).
 * O texto é devolvido apenas ao JS desta app, que o interpreta no telemóvel — nunca é enviado ao servidor.
 */
internal class SmsInbox(private val context: Context) {

  fun read(sinceMs: Long, limit: Int): List<Map<String, Any?>> {
    if (context.checkSelfPermission(Manifest.permission.READ_SMS) != PackageManager.PERMISSION_GRANTED) {
      throw SecurityException("READ_SMS não concedida")
    }
    val max = limit.coerceIn(1, 1000)
    val out = ArrayList<Map<String, Any?>>()
    val cursor = context.contentResolver.query(
      INBOX,
      arrayOf("_id", "address", "body", "date"),
      "date > ?",
      arrayOf(sinceMs.toString()),
      "date DESC",
    ) ?: return out
    cursor.use { c ->
      val iId = c.getColumnIndex("_id")
      val iAddress = c.getColumnIndex("address")
      val iBody = c.getColumnIndex("body")
      val iDate = c.getColumnIndex("date")
      while (c.moveToNext() && out.size < max) {
        out.add(
          mapOf(
            "id" to c.getLong(iId).toDouble(),
            "sender" to (if (iAddress >= 0) c.getString(iAddress) else null),
            "body" to (if (iBody >= 0) c.getString(iBody) else null),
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
