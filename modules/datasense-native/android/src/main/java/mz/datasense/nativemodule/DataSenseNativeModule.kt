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
    AsyncFunction("getHourlyByApp") { from: Double, to: Double, mobileOnly: Boolean? ->
      requireUsageAccess()
      HourlyByApp(context).query(from.toLong(), to.toLong(), mobileOnly = mobileOnly == true)
    }

    /** Totais do aparelho (SIM e Wi‑Fi) no período, como nas Definições do Android. */
    AsyncFunction("getDeviceTotals") { from: Double, to: Double ->
      requireUsageAccess()
      HourlyByApp(context).deviceTotals(from.toLong(), to.toLong())
    }

    /** Resumo periódico em segundo plano (WorkManager, 15 min). */
    Function("scheduleBackgroundSync") {
      UsageSnapshotWorker.schedule(context)
    }

    Function("cancelBackgroundSync") {
      UsageSnapshotWorker.cancel(context)
    }

    /** Verificação diária (≈ 22:00) das SMS com a app fechada; no máximo uma notificação silenciosa por dia. */
    Function("scheduleSmsNightly") { senders: List<String> ->
      SmsNightlyWorker.schedule(context, senders)
    }

    Function("cancelSmsNightly") {
      SmsNightlyWorker.cancel(context)
    }

    Function("markSmsScanned") { at: Double ->
      SmsNightlyWorker.markScanned(context, at.toLong())
    }

    Function("getSmsNightlyStatus") {
      SmsNightlyWorker.status(context)
    }

    /** Notificação permanente com a velocidade da rede (serviço em primeiro plano; a app tem de estar à frente). */
    Function("startNetSpeed") {
      NetSpeedService.start(context)
    }

    Function("stopNetSpeed") {
      NetSpeedService.stop(context)
    }

    Function("isNetSpeedRunning") {
      NetSpeedService.running
    }

    Function("getSnapshot") {
      UsageSnapshotWorker.snapshot(context)
    }

    /** Abre as definições de otimização de bateria (OEMs que matam tarefas em segundo plano). */
    Function("openBatterySettings") {
      UsageSnapshotWorker.openBatterySettings(context)
    }

    /** true se a app está isenta da otimização de bateria (Doze). */
    Function("isIgnoringBatteryOptimizations") {
      OemSettings.isIgnoringBatteryOptimizations(context)
    }

    /** Fabricante, família (xiaomi, transsion, huawei, oppo, vivo, samsung, other) e se há ecrã de arranque automático conhecido. */
    Function("getOemInfo") {
      OemSettings.info()
    }

    /** Abre o ecrã de arranque automático do fabricante; "oem", "generic" (lista geral de bateria) ou "none". */
    Function("openAutoStartSettings") {
      OemSettings.openAutoStart(context)
    }

    /**
     * Aviso de «saldo baixo» avaliado pelo trabalho em segundo plano, sem a app aberta e sem token de sessão:
     * `remainingBytes` = dados livres às `baselineAt`; o consumo móvel desde então é medido no aparelho.
     */
    Function("setLowBalanceWatch") { remainingBytes: Double, totalBytes: Double, thresholdPct: Double, baselineAt: Double, expiresAt: Double? ->
      UsageSnapshotWorker.setLowBalanceWatch(context, remainingBytes, totalBytes, thresholdPct, baselineAt.toLong(), expiresAt?.toLong())
    }

    Function("clearLowBalanceWatch") {
      UsageSnapshotWorker.clearLowBalanceWatch(context)
    }

    /** Guarda um ficheiro (base64) em Transferências; devolve o URI. */
    AsyncFunction("saveFile") { name: String, mime: String, base64: String ->
      try {
        FileExport(context).save(name, mime, base64)
      } catch (e: UnsupportedOperationException) {
        throw CodedException("ERR_UNSUPPORTED", e.message, e)
      }
    }

    Function("shareFile") { uri: String, mime: String, title: String ->
      FileExport(context).share(uri, mime, title)
    }

    Function("openFile") { uri: String, mime: String ->
      try {
        FileExport(context).open(uri, mime)
        true
      } catch (e: android.content.ActivityNotFoundException) {
        false
      }
    }

    /** Ícone (PNG base64) e se é um serviço do sistema, por pacote Android. */
    AsyncFunction("getAppInfo") { packages: List<String> ->
      AppInfo(context).query(packages)
    }

    /** Só SMS de remetentes de operadora (filtro nativo; ver SmsInbox). `senders` = remetentes conhecidos do catálogo. */
    AsyncFunction("readSms") { since: Double, limit: Int, senders: List<String>? ->
      try {
        SmsInbox(context).read(since.toLong(), limit, senders ?: emptyList())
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

    /** USSD dentro da app (serviço de acessibilidade, só para ativar pacotes): estado, ativação e sessão com respostas. */
    Function("isUssdServiceEnabled") {
      UssdBridge.isEnabled(context)
    }

    Function("openAccessibilitySettings") {
      UssdBridge.openSettings(context)
    }

    AsyncFunction("ussdSessionStart") { code: String, subscriptionId: Int?, promise: Promise ->
      UssdBridge.start(context, code, subscriptionId, promise)
    }

    AsyncFunction("ussdSessionReply") { text: String, promise: Promise ->
      UssdBridge.reply(text, promise)
    }

    Function("ussdSessionEnd") {
      UssdBridge.end()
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
