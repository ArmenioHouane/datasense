package mz.datasense.nativemodule

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.ServiceInfo
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.Typeface
import android.graphics.drawable.Icon
import android.net.ConnectivityManager
import android.net.NetworkCapabilities
import android.net.TrafficStats
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.SystemClock
import java.util.Locale

/**
 * Notificação permanente com a velocidade da rede (descarga e envio), em tempo real.
 *
 * Mede os bytes do aparelho (TrafficStats) a cada segundo e mostra o valor no ícone da barra de estado e no texto da
 * notificação. Pára de atualizar com o ecrã desligado (poupa bateria) e retoma ao ligar. Tudo local: não usa a rede
 * nem guarda nada. É um serviço em primeiro plano porque o Android só permite uma notificação permanente assim.
 */
class NetSpeedService : Service() {

  private val handler = Handler(Looper.getMainLooper())
  private var lastRx = 0L
  private var lastTx = 0L
  private var lastAt = 0L
  private var screenOn = true
  private var receiverRegistered = false
  // Só se volta a notificar quando o conteúdo muda (parado = "0 B/s" repetido não faz nada); ícones em cache.
  private var lastKey: String? = null
  private val icons = object : LinkedHashMap<String, Icon>(16, 0.75f, true) {
    override fun removeEldestEntry(eldest: MutableMap.MutableEntry<String, Icon>?): Boolean = size > ICON_CACHE
  }
  private val iconPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
    color = Color.WHITE
    typeface = Typeface.DEFAULT_BOLD
    textAlign = Paint.Align.CENTER
  }
  private var contentIntent: PendingIntent? = null

  private val tick = object : Runnable {
    override fun run() {
      update()
      if (screenOn) handler.postDelayed(this, INTERVAL_MS)
    }
  }

  private val screenReceiver = object : BroadcastReceiver() {
    override fun onReceive(context: Context?, intent: Intent?) {
      when (intent?.action) {
        Intent.ACTION_SCREEN_OFF -> {
          screenOn = false
          handler.removeCallbacks(tick)
        }
        Intent.ACTION_SCREEN_ON -> {
          screenOn = true
          resetBaseline()
          handler.removeCallbacks(tick)
          handler.post(tick)
        }
      }
    }
  }

  override fun onBind(intent: Intent?): IBinder? = null

  override fun onCreate() {
    super.onCreate()
    running = true
    createChannel()
    val first = build("0", "B", "A medir a velocidade…", "")
    if (Build.VERSION.SDK_INT >= 34) {
      startForeground(NOTIFICATION_ID, first, ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE)
    } else {
      startForeground(NOTIFICATION_ID, first)
    }
    registerReceiver(screenReceiver, IntentFilter().apply {
      addAction(Intent.ACTION_SCREEN_ON)
      addAction(Intent.ACTION_SCREEN_OFF)
    })
    receiverRegistered = true
    resetBaseline()
    handler.postDelayed(tick, INTERVAL_MS)
  }

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int = START_STICKY

  override fun onDestroy() {
    running = false
    icons.clear()
    handler.removeCallbacks(tick)
    if (receiverRegistered) {
      try {
        unregisterReceiver(screenReceiver)
      } catch (e: IllegalArgumentException) {
        // já removido
      }
      receiverRegistered = false
    }
    super.onDestroy()
  }

  private fun resetBaseline() {
    lastRx = TrafficStats.getTotalRxBytes()
    lastTx = TrafficStats.getTotalTxBytes()
    lastAt = SystemClock.elapsedRealtime()
  }

  private fun update() {
    val now = SystemClock.elapsedRealtime()
    val rx = TrafficStats.getTotalRxBytes()
    val tx = TrafficStats.getTotalTxBytes()
    val dt = now - lastAt
    if (rx < 0 || tx < 0 || dt <= 0) {
      post("-", "", "Velocidade indisponível neste telemóvel", networkLabel())
      return
    }
    val down = ((rx - lastRx).coerceAtLeast(0) * 1000.0) / dt
    val up = ((tx - lastTx).coerceAtLeast(0) * 1000.0) / dt
    lastRx = rx
    lastTx = tx
    lastAt = now
    val (num, unit) = iconText(down)
    val title = "↓ ${format(down)}   ↑ ${format(up)}"
    post(num, unit, title, networkLabel())
  }

  private fun post(num: String, unit: String, title: String, text: String) {
    val key = "$num|$unit|$title|$text"
    if (key == lastKey) return
    val nm = getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager ?: return
    nm.notify(NOTIFICATION_ID, build(num, unit, title, text))
    lastKey = key
  }

  private fun networkLabel(): String {
    val cm = getSystemService(Context.CONNECTIVITY_SERVICE) as? ConnectivityManager ?: return ""
    return try {
      val caps = cm.getNetworkCapabilities(cm.activeNetwork) ?: return "Sem ligação"
      when {
        caps.hasTransport(NetworkCapabilities.TRANSPORT_WIFI) -> "Wi-Fi"
        caps.hasTransport(NetworkCapabilities.TRANSPORT_CELLULAR) -> "Dados móveis"
        caps.hasTransport(NetworkCapabilities.TRANSPORT_ETHERNET) -> "Cabo"
        else -> "Ligado"
      }
    } catch (e: SecurityException) {
      ""
    }
  }

  private fun createChannel() {
    if (Build.VERSION.SDK_INT < 26) return
    val nm = getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager ?: return
    val ch = NotificationChannel(CHANNEL, "Velocidade da rede", NotificationManager.IMPORTANCE_LOW)
    ch.description = "Notificação permanente com a velocidade de descarga e envio"
    ch.setShowBadge(false)
    ch.setSound(null, null)
    ch.enableVibration(false)
    nm.createNotificationChannel(ch)
  }

  private fun build(num: String, unit: String, title: String, text: String): Notification {
    val pi = contentIntent ?: packageManager.getLaunchIntentForPackage(packageName)?.apply {
      addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP)
    }?.let { PendingIntent.getActivity(this, 0, it, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE) }?.also { contentIntent = it }
    val b = if (Build.VERSION.SDK_INT >= 26) Notification.Builder(this, CHANNEL) else Notification.Builder(this)
    b.setSmallIcon(speedIcon(num, unit))
      .setContentTitle(title)
      .setContentText(text)
      .setOngoing(true)
      .setOnlyAlertOnce(true)
      .setShowWhen(false)
      .setCategory(Notification.CATEGORY_SERVICE)
    if (pi != null) b.setContentIntent(pi)
    return b.build()
  }

  /** Ícone da barra de estado com o número e a unidade (só conta o canal alfa: o sistema pinta-o). */
  private fun speedIcon(num: String, unit: String): Icon = icons.getOrPut("$num|$unit") { drawIcon(num, unit) }

  private fun drawIcon(num: String, unit: String): Icon {
    val size = 96
    val bmp = Bitmap.createBitmap(size, size, Bitmap.Config.ARGB_8888)
    val c = Canvas(bmp)
    val p = iconPaint
    p.textSize = if (num.length >= 4) 44f else if (num.length == 3) 52f else 64f
    c.drawText(num, size / 2f, if (unit.isEmpty()) size * 0.68f else size * 0.52f, p)
    if (unit.isNotEmpty()) {
      p.textSize = 34f
      c.drawText(unit, size / 2f, size * 0.92f, p)
    }
    return Icon.createWithBitmap(bmp)
  }

  companion object {
    private const val CHANNEL = "datasense_speed"
    private const val NOTIFICATION_ID = 7202
    private const val INTERVAL_MS = 1000L
    private const val ICON_CACHE = 48
    private const val PREFS = "datasense_netspeed"
    private const val K_ENABLED = "enabled"

    private fun prefs(ctx: Context) = ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE)

    /** Estava ligada pelo utilizador? (o recetor de arranque volta a ligá-la.) */
    fun wasEnabled(ctx: Context): Boolean = prefs(ctx).getBoolean(K_ENABLED, false)

    @Volatile
    var running = false
      private set

    /** B/s → "820 KB/s", "1,2 MB/s" (uma casa decimal a partir de 10 KB). */
    internal fun format(bytesPerSec: Double): String {
      val kb = bytesPerSec / 1024.0
      return when {
        kb < 1.0 -> String.format(Locale("pt", "PT"), "%.0f B/s", bytesPerSec)
        kb < 1000.0 -> String.format(Locale("pt", "PT"), if (kb < 10) "%.1f KB/s" else "%.0f KB/s", kb)
        else -> String.format(Locale("pt", "PT"), "%.1f MB/s", kb / 1024.0)
      }
    }

    /** Texto curto do ícone: número e unidade (B, K, M). */
    internal fun iconText(bytesPerSec: Double): Pair<String, String> {
      val kb = bytesPerSec / 1024.0
      return when {
        kb < 1.0 -> Pair(String.format(Locale.US, "%.0f", bytesPerSec), "B")
        kb < 1000.0 -> Pair(String.format(Locale.US, if (kb < 10) "%.1f" else "%.0f", kb), "K")
        else -> Pair(String.format(Locale.US, "%.1f", kb / 1024.0), "M")
      }
    }

    /** Arranca o serviço (a app tem de estar à frente). false se o Android não deixar. */
    fun start(context: Context): Boolean {
      prefs(context).edit().putBoolean(K_ENABLED, true).apply()
      return try {
        val i = Intent(context, NetSpeedService::class.java)
        if (Build.VERSION.SDK_INT >= 26) context.startForegroundService(i) else context.startService(i)
        true
      } catch (e: Exception) {
        false
      }
    }

    fun stop(context: Context) {
      prefs(context).edit().putBoolean(K_ENABLED, false).apply()
      try {
        context.stopService(Intent(context, NetSpeedService::class.java))
      } catch (e: Exception) {
        // já parado
      }
    }
  }
}
