package mz.datasense.nativemodule

import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.os.Build
import android.os.PowerManager

/**
 * Ajuda contra os "matadores de apps" dos fabricantes (Xiaomi/MIUI, Transsion = Tecno/Infinix/itel, Huawei, Oppo, Vivo):
 * estado da isenção de bateria e abertura do ecrã de arranque automático.
 *
 * Os componentes abaixo são os conhecidos de versões habituais de cada sistema; mudam entre versões e não há API
 * pública, por isso cada um é tentado por ordem e, se nenhum abrir, cai-se na lista geral de otimização de bateria.
 * (Melhor esforço: por validar em aparelhos reais.)
 */
internal object OemSettings {

  private data class Target(val pkg: String, val cls: String)

  private val XIAOMI = listOf(
    Target("com.miui.securitycenter", "com.miui.permcenter.autostart.AutoStartManagementActivity"),
    Target("com.miui.securitycenter", "com.miui.powercenter.PowerSettings"),
  )
  private val TRANSSION = listOf(
    Target("com.transsion.phonemaster", "com.cyin.himgr.autostart.AutoStartActivity"),
    Target("com.transsion.phonemanager", "com.transsion.phonemanager.autostart.AutoStartActivity"),
    Target("com.itel.autobootmanager", "com.itel.autobootmanager.activity.AutoBootMgrActivity"),
    Target("com.transsion.phonemaster", "com.cyin.himgr.powermanager.PowerManagerActivity"),
  )
  private val HUAWEI = listOf(
    Target("com.huawei.systemmanager", "com.huawei.systemmanager.startupmgr.ui.StartupNormalAppListActivity"),
    Target("com.huawei.systemmanager", "com.huawei.systemmanager.optimize.process.ProtectActivity"),
  )
  private val OPPO = listOf(
    Target("com.coloros.safecenter", "com.coloros.safecenter.permission.startup.StartupAppListActivity"),
    Target("com.coloros.safecenter", "com.coloros.safecenter.startupapp.StartupAppListActivity"),
    Target("com.oppo.safe", "com.oppo.safe.permission.startup.StartupAppListActivity"),
  )
  private val VIVO = listOf(
    Target("com.vivo.permissionmanager", "com.vivo.permissionmanager.activity.BgStartUpManagerActivity"),
    Target("com.iqoo.secure", "com.iqoo.secure.ui.phoneoptimize.AddWhiteListActivity"),
    Target("com.iqoo.secure", "com.iqoo.secure.ui.phoneoptimize.BgStartUpManager"),
  )

  fun family(): String {
    val id = (Build.MANUFACTURER + " " + Build.BRAND).lowercase()
    return when {
      "xiaomi" in id || "redmi" in id || "poco" in id -> "xiaomi"
      "tecno" in id || "infinix" in id || "itel" in id || "transsion" in id -> "transsion"
      "huawei" in id || "honor" in id -> "huawei"
      "oppo" in id || "realme" in id || "oneplus" in id -> "oppo"
      "vivo" in id || "iqoo" in id -> "vivo"
      "samsung" in id -> "samsung"
      else -> "other"
    }
  }

  private fun targets(family: String): List<Target> = when (family) {
    "xiaomi" -> XIAOMI
    "transsion" -> TRANSSION
    "huawei" -> HUAWEI
    "oppo" -> OPPO
    "vivo" -> VIVO
    else -> emptyList()
  }

  fun info(): Map<String, Any?> {
    val f = family()
    return mapOf("manufacturer" to Build.MANUFACTURER, "family" to f, "autoStartKnown" to targets(f).isNotEmpty())
  }

  fun isIgnoringBatteryOptimizations(context: Context): Boolean {
    val pm = context.getSystemService(Context.POWER_SERVICE) as? PowerManager ?: return false
    return try {
      pm.isIgnoringBatteryOptimizations(context.packageName)
    } catch (e: Exception) {
      false
    }
  }

  /** "oem" se abriu o ecrã de arranque automático do fabricante; "generic" se caiu na lista geral de bateria; "none". */
  fun openAutoStart(context: Context): String {
    for (t in targets(family())) {
      try {
        val i = Intent().setComponent(ComponentName(t.pkg, t.cls)).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        context.startActivity(i)
        return "oem"
      } catch (e: Exception) {
        // componente inexistente nesta versão (ActivityNotFound/Security): tenta o seguinte
      }
    }
    return if (UsageSnapshotWorker.openBatterySettings(context)) "generic" else "none"
  }
}
