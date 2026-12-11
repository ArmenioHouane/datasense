package mz.datasense.nativemodule

import android.content.Context
import android.content.pm.ApplicationInfo
import android.content.pm.PackageManager
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.drawable.BitmapDrawable
import android.graphics.drawable.Drawable
import android.util.Base64
import java.io.ByteArrayOutputStream

/**
 * Ícone real e tipo de cada app: `icon` (PNG em base64, ~96 px) e `system` = app do sistema **sem ícone
 * no lançador** (serviços como «Speech Recognition» ou «Google Services Framework», que o utilizador
 * não reconhece). Apps de fábrica com ícone visível (Play Store, Chrome…) contam como apps normais.
 */
internal class AppInfo(private val context: Context) {
  private val pm: PackageManager = context.packageManager

  fun query(packages: List<String>, sizePx: Int = 96): Map<String, Map<String, Any?>> =
    packages.distinct().associateWith { pkg -> describe(pkg, sizePx) }

  private fun describe(pkg: String, sizePx: Int): Map<String, Any?> {
    val info = try {
      pm.getApplicationInfo(pkg, 0)
    } catch (e: PackageManager.NameNotFoundException) {
      return mapOf("icon" to null, "system" to true)
    }
    val factory = (info.flags and (ApplicationInfo.FLAG_SYSTEM or ApplicationInfo.FLAG_UPDATED_SYSTEM_APP)) != 0
    val launchable = pm.getLaunchIntentForPackage(pkg) != null
    val icon = if (launchable || !factory) iconOf(pkg, sizePx) else null
    return mapOf("icon" to icon, "system" to (factory && !launchable))
  }

  private fun iconOf(pkg: String, sizePx: Int): String? = try {
    val bitmap = toBitmap(pm.getApplicationIcon(pkg), sizePx)
    val out = ByteArrayOutputStream()
    bitmap.compress(Bitmap.CompressFormat.PNG, 100, out)
    Base64.encodeToString(out.toByteArray(), Base64.NO_WRAP)
  } catch (e: Exception) {
    null
  }

  private fun toBitmap(d: Drawable, size: Int): Bitmap {
    if (d is BitmapDrawable && d.bitmap.width == size && d.bitmap.height == size) return d.bitmap
    val bitmap = Bitmap.createBitmap(size, size, Bitmap.Config.ARGB_8888)
    val canvas = Canvas(bitmap)
    d.setBounds(0, 0, size, size)
    d.draw(canvas)
    return bitmap
  }
}
