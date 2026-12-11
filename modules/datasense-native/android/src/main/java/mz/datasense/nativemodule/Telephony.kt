package mz.datasense.nativemodule

import android.Manifest
import android.content.Context
import android.content.pm.PackageManager
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.telephony.SubscriptionInfo
import android.telephony.SubscriptionManager
import android.telephony.TelephonyManager
import androidx.annotation.RequiresApi

internal class Telephony(private val context: Context) {

  private fun granted(permission: String) = context.checkSelfPermission(permission) == PackageManager.PERMISSION_GRANTED

  /** Cartões SIM ativos. Requer READ_PHONE_STATE. */
  fun simCards(): List<Map<String, Any?>> {
    if (!granted(Manifest.permission.READ_PHONE_STATE)) throw SecurityException("READ_PHONE_STATE não concedida")
    val sm = context.getSystemService(SubscriptionManager::class.java) ?: return emptyList()
    val list: List<SubscriptionInfo> = sm.activeSubscriptionInfoList ?: emptyList()
    return list.map { s ->
      mapOf("subscriptionId" to s.subscriptionId, "slot" to s.simSlotIndex + 1, "carrierName" to s.carrierName?.toString(), "displayName" to s.displayName?.toString(), "mcc" to mccOf(s), "mnc" to mncOf(s))
    }
  }

  private fun mccOf(s: SubscriptionInfo): String? = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) s.mccString else @Suppress("DEPRECATION") s.mcc.toString()

  private fun mncOf(s: SubscriptionInfo): String? = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) s.mncString else @Suppress("DEPRECATION") s.mnc.toString().padStart(2, '0')

  /** Pedido USSD de resposta única; menus interativos não são suportados pela API do Android. */
  /**
   * `sendUssdRequest` só existe a partir do Android 8 (API 26); a app suporta Android 7 (API 24),
   * por isso em versões antigas lança [UnsupportedOperationException] e o JS abre o marcador.
   */
  fun sendUssd(code: String, subscriptionId: Int?, onResult: (String) -> Unit, onError: (Int) -> Unit) {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) throw UnsupportedOperationException("USSD direto requer Android 8 ou superior")
    if (!granted(Manifest.permission.CALL_PHONE)) throw SecurityException("CALL_PHONE não concedida")
    sendUssdApi26(code, subscriptionId, onResult, onError)
  }

  @RequiresApi(Build.VERSION_CODES.O)
  private fun sendUssdApi26(code: String, subscriptionId: Int?, onResult: (String) -> Unit, onError: (Int) -> Unit) {
    val base = context.getSystemService(TelephonyManager::class.java) ?: throw IllegalStateException("TelephonyManager indisponível")
    val tm = if (subscriptionId != null) base.createForSubscriptionId(subscriptionId) else base
    tm.sendUssdRequest(
      code,
      object : TelephonyManager.UssdResponseCallback() {
        override fun onReceiveUssdResponse(telephonyManager: TelephonyManager, request: String, response: CharSequence) {
          onResult(response.toString())
        }

        override fun onReceiveUssdResponseFailed(telephonyManager: TelephonyManager, request: String, failureCode: Int) {
          onError(failureCode)
        }
      },
      Handler(Looper.getMainLooper()),
    )
  }
}
