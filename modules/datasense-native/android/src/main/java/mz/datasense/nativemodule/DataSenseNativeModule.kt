package mz.datasense.nativemodule

import android.content.Context
import android.content.Intent
import expo.modules.kotlin.Promise
import expo.modules.kotlin.exception.CodedException
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

/** Ponte nativa do DataSense (Expo Modules API). JS: requireOptionalNativeModule('DataSenseNative'). */
class DataSenseNativeModule : Module() {

  private val context: Context
    get() = appContext.reactContext ?: throw CodedException("ERR_NO_CONTEXT", "Contexto Android indisponível", null)

  private var pendingShare: String? = null

  override fun definition() = ModuleDefinition {
    Name("DataSenseNative")

    Events(EVENT_SHARED_TEXT)

    Function("hasUsageAccess") {
      UsageAccess.isGranted(context)
    }

    Function("openUsageAccessSettings") {
      UsageAccess.openSettings(context)
    }

    Function("openAppSettings") { packageName: String ->
      UsageAccess.openAppDetails(context, packageName)
    }

    /** Consumo móvel por app e por hora, no formato de POST /v1/usage. */
    AsyncFunction("getHourlyByApp") { from: Double, to: Double ->
      requireUsageAccess()
      HourlyByApp(context).query(from.toLong(), to.toLong())
    }

    AsyncFunction("readSms") { since: Double, limit: Int ->
      try {
        SmsInbox(context).read(since.toLong(), limit)
      } catch (e: SecurityException) {
        throw CodedException("ERR_PERMISSION", e.message, e)
      }
    }

    AsyncFunction("getSimCards") {
      try {
        Telephony(context).simCards()
      } catch (e: SecurityException) {
        throw CodedException("ERR_PERMISSION", e.message, e)
      }
    }

    AsyncFunction("sendUssd") { code: String, subscriptionId: Int?, promise: Promise ->
      try {
        Telephony(context).sendUssd(
          code,
          subscriptionId,
          onResult = { text -> promise.resolve(text) },
          onError = { failure -> promise.reject("ERR_USSD", "A operadora não respondeu (código $failure)", null) },
        )
      } catch (e: SecurityException) {
        promise.reject("ERR_PERMISSION", e.message, e)
      } catch (e: UnsupportedOperationException) {
        promise.reject("ERR_USSD_UNSUPPORTED", e.message, e)
      } catch (e: Exception) {
        promise.reject("ERR_USSD", e.message, e)
      }
    }

    Function("getInitialSharedText") {
      val fromLaunch = appContext.currentActivity?.intent?.let { consumeShare(it) }
      val text = fromLaunch ?: pendingShare
      pendingShare = null
      text
    }

    OnNewIntent { intent ->
      val text = consumeShare(intent) ?: return@OnNewIntent
      pendingShare = text
      sendEvent(EVENT_SHARED_TEXT, mapOf("text" to text))
    }
  }

  private fun requireUsageAccess() {
    if (!UsageAccess.isGranted(context)) throw CodedException("ERR_USAGE_ACCESS", "Acesso de utilização não concedido", null)
  }

  private fun consumeShare(intent: Intent): String? {
    if (intent.action != Intent.ACTION_SEND || intent.type?.startsWith("text/") != true) return null
    val text = intent.getStringExtra(Intent.EXTRA_TEXT)?.takeIf { it.isNotBlank() } ?: return null
    intent.removeExtra(Intent.EXTRA_TEXT)
    return text
  }

  private companion object {
    const val EVENT_SHARED_TEXT = "onSharedText"
  }
}
