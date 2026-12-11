package mz.datasense.nativemodule

import android.content.ContentValues
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.os.Environment
import android.provider.MediaStore
import android.util.Base64
import java.io.IOException

/**
 * Guarda ficheiros (CSV/XLSX) na pasta Transferências e abre a partilha do Android.
 * Android 10+ usa o MediaStore (sem permissões de armazenamento); em versões anteriores
 * o JS recorre à partilha de texto.
 */
class FileExport(private val context: Context) {

  /** Grava o ficheiro (conteúdo em base64) em Transferências e devolve o URI `content://`. */
  fun save(name: String, mime: String, base64: String): String {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) throw UnsupportedOperationException("Guardar ficheiros requer Android 10 ou superior")
    val bytes = Base64.decode(base64, Base64.DEFAULT)
    val resolver = context.contentResolver
    val values = ContentValues().apply {
      put(MediaStore.Downloads.DISPLAY_NAME, name)
      put(MediaStore.Downloads.MIME_TYPE, mime)
      put(MediaStore.Downloads.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS)
      put(MediaStore.Downloads.IS_PENDING, 1)
    }
    val uri = resolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values) ?: throw IOException("Não foi possível criar o ficheiro")
    try {
      resolver.openOutputStream(uri)?.use { it.write(bytes) } ?: throw IOException("Não foi possível escrever o ficheiro")
      values.clear()
      values.put(MediaStore.Downloads.IS_PENDING, 0)
      resolver.update(uri, values, null, null)
    } catch (e: Exception) {
      resolver.delete(uri, null, null)
      throw e
    }
    return uri.toString()
  }

  fun share(uri: String, mime: String, title: String) {
    val send = Intent(Intent.ACTION_SEND).apply {
      type = mime
      putExtra(Intent.EXTRA_STREAM, Uri.parse(uri))
      addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
    }
    start(Intent.createChooser(send, title))
  }

  fun open(uri: String, mime: String) {
    val view = Intent(Intent.ACTION_VIEW).apply {
      setDataAndType(Uri.parse(uri), mime)
      addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
    }
    start(view)
  }

  private fun start(intent: Intent) {
    intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
    context.startActivity(intent)
  }
}
