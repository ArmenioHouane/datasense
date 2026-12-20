package mz.datasense.nativemodule

import android.app.PendingIntent
import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.ComponentName
import android.content.Context
import android.view.View
import android.widget.RemoteViews
import org.json.JSONObject
import java.util.Locale

/** Widget 2x1: consumo móvel de hoje, últimas 24 h e idade do último resumo (SharedPreferences "datasense_snapshot"). */
class DataSenseWidgetProvider : AppWidgetProvider() {

  override fun onUpdate(context: Context, appWidgetManager: AppWidgetManager, appWidgetIds: IntArray) {
    for (id in appWidgetIds) {
      appWidgetManager.updateAppWidget(id, build(context))
    }
  }

  companion object {
    /** Redesenha todos os widgets instalados; nunca lança (não deve afetar o worker). */
    fun updateAll(context: Context) {
      try {
        val app = context.applicationContext
        val mgr = AppWidgetManager.getInstance(app)
        val ids = mgr.getAppWidgetIds(ComponentName(app, DataSenseWidgetProvider::class.java))
        if (ids.isEmpty()) return
        val views = build(app)
        for (id in ids) mgr.updateAppWidget(id, views)
      } catch (e: Exception) {
        // widget é acessório
      }
    }

    private fun build(context: Context): RemoteViews {
      val views = RemoteViews(context.packageName, R.layout.datasense_widget)
      val o: JSONObject? = try {
        context.getSharedPreferences("datasense_snapshot", Context.MODE_PRIVATE).getString("json", null)?.let { JSONObject(it) }
      } catch (e: Exception) {
        null
      }
      if (o == null || o.optDouble("updatedAt", 0.0) <= 0.0) {
        views.setTextViewText(R.id.datasense_widget_title, context.getString(R.string.datasense_widget_empty))
        views.setViewVisibility(R.id.datasense_widget_line2, View.GONE)
        views.setViewVisibility(R.id.datasense_widget_line3, View.GONE)
      } else {
        val now = System.currentTimeMillis()
        val today = formatBytes(o.optDouble("mobileBytesToday", 0.0))
        val last24 = formatBytes(o.optDouble("mobileBytesLast24h", 0.0))
        val age = formatAge(now - o.optDouble("updatedAt", 0.0).toLong())
        val hasPkg = o.has("pkgRemainingBytes") && !o.isNull("pkgRemainingBytes")
        val expires = o.optLong("pkgExpiresAt", 0L)
        if (hasPkg && (expires == 0L || expires > now)) {
          val rem = formatBytes(o.optDouble("pkgRemainingBytes", 0.0))
          val left = if (expires > now) " · ${formatLeft(expires - now)}" else ""
          views.setTextViewText(R.id.datasense_widget_title, "Livre: $rem$left")
          views.setTextViewText(R.id.datasense_widget_line2, "Hoje: $today · 24 h: $last24")
        } else {
          views.setTextViewText(R.id.datasense_widget_title, "Hoje: $today")
          views.setTextViewText(R.id.datasense_widget_line2, "Últimas 24 h: $last24")
        }
        views.setViewVisibility(R.id.datasense_widget_line2, View.VISIBLE)
        val hasError = !o.isNull("lastError") && o.optString("lastError").isNotEmpty()
        views.setTextViewText(R.id.datasense_widget_line3, if (hasError) "Atualização falhou · $age" else age)
        views.setViewVisibility(R.id.datasense_widget_line3, View.VISIBLE)
      }
      val launch = context.packageManager.getLaunchIntentForPackage(context.packageName)
      if (launch != null) {
        val pi = PendingIntent.getActivity(context, 0, launch, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
        views.setOnClickPendingIntent(R.id.datasense_widget_root, pi)
      }
      return views
    }

    /** MB ou GB, 1 casa decimal, com vírgula decimal. Base 1024, como o resto do app. */
    internal fun formatBytes(bytes: Double): String {
      val b = if (bytes.isNaN() || bytes < 0) 0.0 else bytes
      val mb = b / (1024.0 * 1024.0)
      return if (mb >= 1024.0) {
        String.format(Locale("pt", "PT"), "%.1f GB", mb / 1024.0)
      } else {
        String.format(Locale("pt", "PT"), "%.1f MB", mb)
      }
    }

    internal fun formatAge(ms: Long): String {
      val min = ms / 60_000L
      return when {
        min < 1 -> "agora mesmo"
        min < 60 -> "há $min min"
        min < 1440 -> "há ${min / 60} h"
        else -> "há ${min / 1440} d"
      }
    }

    internal fun formatLeft(ms: Long): String {
      val hours = maxOf(1L, ms / 3_600_000L)
      return if (hours < 24L) "${hours} h" else "${hours / 24L} d"
    }
  }
}
