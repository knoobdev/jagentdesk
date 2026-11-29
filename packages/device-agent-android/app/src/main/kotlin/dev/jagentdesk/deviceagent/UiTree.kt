package dev.jagentdesk.deviceagent

import android.graphics.Rect
import android.os.Build
import android.view.accessibility.AccessibilityNodeInfo
import dev.jagentdesk.deviceagent.core.wire.jsonOf
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject

/**
 * Flattens the on-screen windows into DeviceUiNodeSchema nodes (device pixels). A filter keeps
 * nodes whose text, description or state contains it, plus their ancestors (like the Go agent).
 * Invisible and zero-size nodes are left out.
 */
object UiTree {
    private class Node(
        val info: AccessibilityNodeInfo,
        val role: String,
        val text: String?,
        val label: String?,
        val value: String?,
        val bounds: Rect,
        val children: MutableList<Node> = ArrayList(),
    )

    private const val MAX_DEPTH = 80

    private fun build(info: AccessibilityNodeInfo, depth: Int, budget: IntArray): Node? {
        if (budget[0] <= 0 || depth > MAX_DEPTH) return null
        budget[0]--
        val b = Rect()
        info.getBoundsInScreen(b)
        val text = info.text?.toString()?.takeIf { it.isNotBlank() }
            ?.let { if (Build.VERSION.SDK_INT >= 26 && info.isShowingHintText) null else it }
        val desc = info.contentDescription?.toString()?.takeIf { it.isNotBlank() }
        val hint = if (Build.VERSION.SDK_INT >= 26) info.hintText?.toString()?.takeIf { it.isNotBlank() } else null
        val state = when {
            Build.VERSION.SDK_INT >= 30 && !info.stateDescription.isNullOrBlank() -> info.stateDescription.toString()
            info.isCheckable -> if (info.isChecked) "checked" else "unchecked"
            else -> null
        }
        val node = Node(info, info.className?.toString()?.substringAfterLast('.')?.take(64) ?: "View", text, desc ?: hint, state, b)
        for (i in 0 until info.childCount) {
            val c = info.getChild(i) ?: continue
            build(c, depth + 1, budget)?.let { node.children.add(it) }
        }
        return node
    }

    private fun matches(n: Node, filter: String) = listOf(n.text, n.label, n.value).any { it?.contains(filter, ignoreCase = true) == true }

    fun flatten(roots: List<AccessibilityNodeInfo>, filter: String?, maxNodes: Int): Pair<List<JsonObject>, Boolean> {
        val budget = intArrayOf(maxNodes * 6 + 2000)
        val trees = roots.mapNotNull { build(it, 0, budget) }
        val keep = HashSet<Node>()
        if (filter != null) {
            fun mark(n: Node): Boolean {
                var hit = matches(n, filter)
                for (c in n.children) if (mark(c)) hit = true
                if (hit) keep.add(n)
                return hit
            }
            trees.forEach { mark(it) }
        }
        val out = ArrayList<JsonObject>()
        var truncated = budget[0] <= 0
        fun walk(n: Node, parent: String?, depth: Int) {
            if (filter != null && n !in keep) return
            val visible = n.info.isVisibleToUser && n.bounds.width() > 0 && n.bounds.height() > 0
            var id = parent
            if (visible) {
                if (out.size >= maxNodes) {
                    truncated = true
                    return
                }
                id = "n${out.size}"
                val i = n.info
                out.add(
                    jsonOf(
                        "id" to id,
                        "parentId" to parent,
                        "depth" to depth,
                        "role" to n.role,
                        "text" to n.text?.take(2000),
                        "label" to n.label?.take(2000),
                        "value" to n.value?.take(2000),
                        "bounds" to jsonOf("x" to n.bounds.left, "y" to n.bounds.top, "width" to n.bounds.width(), "height" to n.bounds.height()),
                        "enabled" to i.isEnabled,
                        "focused" to (i.isFocused || i.isAccessibilityFocused),
                        "clickable" to (i.isClickable || i.isLongClickable || i.isCheckable),
                        "scrollable" to i.isScrollable,
                        "app" to i.packageName?.toString()?.take(200),
                    ).let { o -> JsonObject(o.filter { (k, v) -> k == "parentId" || v !is JsonNull }) },
                )
            }
            for (c in n.children) walk(c, id, if (visible) depth + 1 else depth)
        }
        for (t in trees) walk(t, null, 0)
        return out to truncated
    }
}
