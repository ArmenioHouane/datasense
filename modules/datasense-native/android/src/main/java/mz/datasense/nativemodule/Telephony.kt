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

  /** Cartões SIM ativos. Requer READ_PHONE_STATE (o número, quando o SIM o tem gravado, READ_PHONE_NUMBERS). */
  fun simCards(): List<Map<String, Any?>> {
    if (!granted(Manifest.permission.READ_PHONE_STATE)) throw SecurityException("READ_PHONE_STATE não concedida")
    val sm = context.getSystemService(SubscriptionManager::class.java) ?: return emptyList()
    val list: List<SubscriptionInfo> = sm.activeSubscriptionInfoList ?: emptyList()
    val dataId = SubscriptionManager.getDefaultDataSubscriptionId()
    return list.map { s ->
      mapOf(
        "subscriptionId" to s.subscriptionId,
        "slot" to s.simSlotIndex + 1,
        "carrierName" to s.carrierName?.toString(),
        "displayName" to s.displayName?.toString(),
        "mcc" to mccOf(s),
        "mnc" to mncOf(s),
        "number" to numberOf(sm, s),
        "isDataDefault" to (s.subscriptionId == dataId),
      )
    }
  }

  /**
   * Número do SIM, se o cartão o tiver gravado (muitos SIMs de Moçambique não têm: devolve null e a app pede o número).
   * Android 13+: SubscriptionManager.getPhoneNumber; antes: TelephonyManager.line1Number.
   */
  @Suppress("DEPRECATION")
  private fun numberOf(sm: SubscriptionManager, s: SubscriptionInfo): String? {
    val hasPermission = granted(Manifest.permission.READ_PHONE_NUMBERS) || granted(Manifest.permission.READ_SMS)
    if (!hasPermission) return null
    return try {
      val n = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
        sm.getPhoneNumber(s.subscriptionId)
      } else {
        context.getSystemService(TelephonyManager::class.java)?.createForSubscriptionId(s.subscriptionId)?.line1Number
      }
      n?.takeIf { it.isNotBlank() }
    } catch (e: SecurityException) {
      null
    }
  }

  /** Ranhura (1, 2…) do SIM que está a servir dados móveis agora; 0 se não se souber. */
  fun dataSimSlot(): Int {
    if (!granted(Manifest.permission.READ_PHONE_STATE)) return 0
    return try {
      val id = SubscriptionManager.getDefaultDataSubscriptionId()
      if (id == SubscriptionManager.INVALID_SUBSCRIPTION_ID) return 0
      val sm = context.getSystemService(SubscriptionManager::class.java) ?: return 0
      (sm.getActiveSubscriptionInfo(id)?.simSlotIndex ?: -1) + 1
    } catch (e: SecurityException) {
      0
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
