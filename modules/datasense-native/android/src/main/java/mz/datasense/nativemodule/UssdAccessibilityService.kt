package mz.datasense.nativemodule

import android.accessibilityservice.AccessibilityService
import android.os.Bundle
import android.view.accessibility.AccessibilityEvent
import android.view.accessibility.AccessibilityNodeInfo

/**
 * Lê o diálogo USSD do telefone para a app mostrar a resposta da operadora e enviar respostas
 * («1», «2»…) sem o utilizador sair do DataSense. Só atua durante uma sessão pedida pela app
 * ([UssdBridge.waiting]) e só vê as janelas dos pacotes do telefone (res/xml/datasense_ussd_service.xml).
 */
class UssdAccessibilityService : AccessibilityService() {

  override fun onServiceConnected() {
    super.onServiceConnected()
    UssdBridge.service = this
  }

  override fun onUnbind(intent: android.content.Intent?): Boolean {
    if (UssdBridge.service === this) UssdBridge.service = null
    return super.onUnbind(intent)
  }

  override fun onInterrupt() = Unit

  override fun onAccessibilityEvent(event: AccessibilityEvent?) {
    if (event == null || !UssdBridge.waiting) return
    if (event.eventType != AccessibilityEvent.TYPE_WINDOW_STATE_CHANGED && event.eventType != AccessibilityEvent.TYPE_WINDOW_CONTENT_CHANGED) return
    val root = rootInActiveWindow ?: return
    val screen = UssdScreen.read(root) ?: return
    UssdBridge.onScreen(screen)
  }

  /** Escreve [text] no campo do diálogo e carrega em «Enviar». */
  fun fillAndSend(text: String): Boolean {
    val root = rootInActiveWindow ?: return false
    val input = findFirst(root) { it.className?.toString()?.endsWith("EditText") == true } ?: return false
    val args = Bundle().apply { putCharSequence(AccessibilityNodeInfo.ACTION_ARGUMENT_SET_TEXT_CHARSEQUENCE, text) }
    if (!input.performAction(AccessibilityNodeInfo.ACTION_SET_TEXT, args)) return false
    val send = findButton(root, SEND_LABELS) ?: return false
    return send.performAction(AccessibilityNodeInfo.ACTION_CLICK)
  }

  /** Fecha o diálogo (Cancelar/OK) ou, em último caso, volta atrás. */
  fun dismiss() {
    val root = rootInActiveWindow
    val button = root?.let { findButton(it, CLOSE_LABELS) }
    if (button == null || !button.performAction(AccessibilityNodeInfo.ACTION_CLICK)) performGlobalAction(GLOBAL_ACTION_BACK)
  }

  companion object {
    val SEND_LABELS = listOf("enviar", "send", "responder", "reply", "ok")
    val CLOSE_LABELS = listOf("cancelar", "cancel", "fechar", "dismiss", "ok", "terminar")

    fun findFirst(node: AccessibilityNodeInfo, match: (AccessibilityNodeInfo) -> Boolean): AccessibilityNodeInfo? {
      if (match(node)) return node
      for (i in 0 until node.childCount) {
        val found = node.getChild(i)?.let { findFirst(it, match) }
        if (found != null) return found
      }
      return null
    }

    fun findButton(root: AccessibilityNodeInfo, labels: List<String>): AccessibilityNodeInfo? {
      for (label in labels) {
        val hit = findFirst(root) { it.isClickable && it.text?.toString()?.trim()?.lowercase() == label }
        if (hit != null) return hit
      }
      return null
    }
  }
}

/** Ecrã USSD lido: texto da operadora, se pede resposta e os botões visíveis. */
data class UssdScreen(val text: String, val hasInput: Boolean, val buttons: List<String>) {
  companion object {
    fun read(root: AccessibilityNodeInfo): UssdScreen? {
      val texts = mutableListOf<String>()
      val buttons = mutableListOf<String>()
      var input = false
      fun walk(n: AccessibilityNodeInfo) {
        val cls = n.className?.toString().orEmpty()
        val t = n.text?.toString()?.trim().orEmpty()
        when {
          cls.endsWith("EditText") -> input = true
          cls.endsWith("Button") || (n.isClickable && cls.endsWith("TextView") && t.length <= 12 && t.isNotEmpty() && t.lowercase() in UssdAccessibilityService.SEND_LABELS + UssdAccessibilityService.CLOSE_LABELS) ->
            if (t.isNotEmpty()) buttons += t
          cls.endsWith("TextView") && t.isNotEmpty() -> texts += t
        }
        for (i in 0 until n.childCount) n.getChild(i)?.let { walk(it) }
      }
      walk(root)
      val text = texts.joinToString("\n").trim()
      return if (text.isEmpty()) null else UssdScreen(text, input, buttons)
    }
  }
}
