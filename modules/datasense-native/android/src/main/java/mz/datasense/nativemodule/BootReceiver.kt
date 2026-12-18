package mz.datasense.nativemodule

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent

/**
 * Depois de reiniciar (ou de a app ser atualizada) volta a agendar o trabalho em segundo plano e, se estava ligada,
 * a notificação de velocidade. Tudo idempotente (KEEP): se o sistema já os repôs, não duplica nada.
 */
class BootReceiver : BroadcastReceiver() {
  override fun onReceive(context: Context, intent: Intent?) {
    val action = intent?.action
    if (action != Intent.ACTION_BOOT_COMPLETED && action != Intent.ACTION_MY_PACKAGE_REPLACED) return
    val app = context.applicationContext
    try {
      if (UsageSnapshotWorker.isEnabled(app)) UsageSnapshotWorker.schedule(app)
    } catch (e: Exception) {
      // melhor esforço
    }
    try {
      if (SmsNightlyWorker.isEnabled(app)) SmsNightlyWorker.reschedule(app)
    } catch (e: Exception) {
      // melhor esforço
    }
    try {
      if (NetSpeedService.wasEnabled(app)) NetSpeedService.start(app)
    } catch (e: Exception) {
      // o Android pode recusar o serviço em primeiro plano: a app volta a ligá-lo ao abrir
    }
  }
}
