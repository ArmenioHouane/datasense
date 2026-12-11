package mz.datasense.nativemodule

import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.provider.Settings
import android.telecom.PhoneAccountHandle
import android.telecom.TelecomManager
import android.telephony.TelephonyManager
import expo.modules.kotlin.Promise

/**
 * Sessão USSD dentro da app: marca o código, espera pelo diálogo que o [UssdAccessibilityService]
 * lê e devolve o texto; as respostas seguintes (menu «1», «2»…) são escritas no mesmo diálogo.
 * Só existe uma sessão de cada vez.
 */
object UssdBridge {
  @Volatile var service: UssdAccessibilityService? = null
  @Volatile private var pending: Promise? = null
  private var lastText: String? = null
  private var timeout: Runnable? = null
  private val main = Handler(Looper.getMainLooper())

  val waiting: Boolean get() = pending != null

  fun isEnabled(context: Context): Boolean {
    val enabled = Settings.Secure.getString(context.contentResolver, Settings.Secure.ENABLED_ACCESSIBILITY_SERVICES).orEmpty()
    return enabled.contains(UssdAccessibilityService::class.java.name) && service != null
  }

  fun openSettings(context: Context) {
    context.startActivity(Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
  }

  fun start(context: Context, code: String, subscriptionId: Int?, promise: Promise) {
    if (service == null) return promise.reject("ERR_USSD_SERVICE", "Serviço de acessibilidade do DataSense desligado", null)
    if (pending != null) return promise.reject("ERR_USSD_BUSY", "Já há uma consulta USSD em curso", null)
    lastText = null
    pending = promise
    arm(25_000)
    try {
      val call = Intent(Intent.ACTION_CALL, Uri.parse("tel:" + Uri.encode(code))).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
      accountFor(context, subscriptionId)?.let { call.putExtra(TelecomManager.EXTRA_PHONE_ACCOUNT_HANDLE, it) }
      context.startActivity(call)
    } catch (e: SecurityException) {
      fail("ERR_PERMISSION", e.message ?: "Permissão de chamadas em falta")
    } catch (e: Exception) {
      fail("ERR_USSD", e.message ?: "Não foi possível iniciar o USSD")
    }
  }

  fun reply(text: String, promise: Promise) {
    val s = service ?: return promise.reject("ERR_USSD_SERVICE", "Serviço de acessibilidade do DataSense desligado", null)
    if (pending != null) return promise.reject("ERR_USSD_BUSY", "Já há uma consulta USSD em curso", null)
    pending = promise
    arm(20_000)
    main.post {
      if (!s.fillAndSend(text)) fail("ERR_USSD", "O diálogo USSD já não está aberto")
    }
  }

  fun end() {
    val p = pending
    pending = null
    clearTimeout()
    lastText = null
    p?.reject("ERR_USSD_CANCELLED", "Consulta cancelada", null)
    main.post { service?.dismiss() }
  }

  fun onScreen(screen: UssdScreen) {
    if (screen.text == lastText) return
    val p = pending ?: return
    lastText = screen.text
    pending = null
    clearTimeout()
    p.resolve(mapOf("text" to screen.text, "hasInput" to screen.hasInput, "buttons" to screen.buttons))
  }

  private fun fail(code: String, message: String) {
    val p = pending ?: return
    pending = null
    clearTimeout()
    p.reject(code, message, null)
  }

  private fun arm(ms: Long) {
    clearTimeout()
    val r = Runnable { fail("ERR_USSD_TIMEOUT", "A operadora não respondeu a tempo") }
    timeout = r
    main.postDelayed(r, ms)
  }

  private fun clearTimeout() {
    timeout?.let { main.removeCallbacks(it) }
    timeout = null
  }

  /** Conta de chamadas (SIM) que corresponde à subscrição pedida; null usa o SIM por omissão. */
  private fun accountFor(context: Context, subscriptionId: Int?): PhoneAccountHandle? {
    if (subscriptionId == null || Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return null
    return try {
      val telecom = context.getSystemService(TelecomManager::class.java) ?: return null
      val tm = context.getSystemService(TelephonyManager::class.java) ?: return null
      telecom.callCapablePhoneAccounts.firstOrNull { tm.createForPhoneAccountHandle(it)?.subscriptionId == subscriptionId }
    } catch (e: SecurityException) {
      null
    }
  }
}
