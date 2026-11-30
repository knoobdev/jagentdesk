package dev.jagentdesk.deviceagent

import android.app.Activity
import android.content.Context
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.text.InputType
import android.util.TypedValue
import android.view.Gravity
import android.view.View
import android.view.WindowInsets
import android.os.Build
import android.view.ViewGroup
import android.widget.Button
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.Switch
import android.widget.TextView

/** Small view builders: the agent has a handful of plain screens and no UI toolkit dependency. */
object Ui {
    fun dp(c: Context, v: Int) = (v * c.resources.displayMetrics.density).toInt()

    fun color(c: Context, id: Int) = c.getColor(id)

    fun page(a: Activity, build: LinearLayout.() -> Unit): LinearLayout {
        val col = LinearLayout(a).apply {
            orientation = LinearLayout.VERTICAL
            val p = dp(a, 16)
            setPadding(p, dp(a, 24), p, dp(a, 32))
        }
        col.build()
        val scroll = ScrollView(a).apply {
            isFillViewport = true
            addView(col)
            // Android 15 draws apps edge to edge and no longer resizes them for the keyboard:
            // pad by the system bars and the keyboard so every field can scroll into view.
            setOnApplyWindowInsetsListener { v, insets ->
                if (Build.VERSION.SDK_INT >= 30) {
                    val bars = insets.getInsets(WindowInsets.Type.systemBars() or WindowInsets.Type.displayCutout())
                    val ime = insets.getInsets(WindowInsets.Type.ime())
                    v.setPadding(bars.left, bars.top, bars.right, maxOf(bars.bottom, ime.bottom))
                } else {
                    @Suppress("DEPRECATION")
                    v.setPadding(insets.systemWindowInsetLeft, insets.systemWindowInsetTop, insets.systemWindowInsetRight, insets.systemWindowInsetBottom)
                }
                insets
            }
            clipToPadding = false
        }
        a.setContentView(scroll)
        return col
    }

    fun title(parent: LinearLayout, text: String): TextView = TextView(parent.context).apply {
        this.text = text
        setTextSize(TypedValue.COMPLEX_UNIT_SP, 22f)
        typeface = Typeface.DEFAULT_BOLD
        setTextColor(color(context, R.color.text))
        setPadding(0, 0, 0, dp(context, 12))
        parent.addView(this)
    }

    fun heading(parent: LinearLayout, text: String): TextView = TextView(parent.context).apply {
        this.text = text
        setTextSize(TypedValue.COMPLEX_UNIT_SP, 15f)
        typeface = Typeface.DEFAULT_BOLD
        setTextColor(color(context, R.color.text))
        setPadding(0, dp(context, 18), 0, dp(context, 6))
        parent.addView(this)
    }

    fun text(parent: LinearLayout, text: String, muted: Boolean = false, size: Float = 14f): TextView = TextView(parent.context).apply {
        this.text = text
        setTextSize(TypedValue.COMPLEX_UNIT_SP, size)
        setTextColor(color(context, if (muted) R.color.muted else R.color.text))
        setPadding(0, dp(context, 2), 0, dp(context, 6))
        parent.addView(this)
    }

    fun card(parent: LinearLayout, build: LinearLayout.() -> Unit): LinearLayout = LinearLayout(parent.context).apply {
        orientation = LinearLayout.VERTICAL
        val p = dp(context, 14)
        setPadding(p, p, p, p)
        background = GradientDrawable().apply {
            cornerRadius = dp(context, 10).toFloat()
            setColor(color(context, R.color.card))
        }
        layoutParams = LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply {
            bottomMargin = dp(context, 10)
        }
        build()
        parent.addView(this)
    }

    fun button(parent: LinearLayout, text: String, danger: Boolean = false, onClick: () -> Unit): Button = Button(parent.context).apply {
        this.text = text
        isAllCaps = false
        if (danger) setTextColor(color(context, R.color.danger))
        setOnClickListener { onClick() }
        layoutParams = LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT)
        parent.addView(this)
    }

    fun row(parent: LinearLayout, build: LinearLayout.() -> Unit): LinearLayout = LinearLayout(parent.context).apply {
        orientation = LinearLayout.HORIZONTAL
        gravity = Gravity.CENTER_VERTICAL
        build()
        parent.addView(this)
    }

    fun toggle(parent: LinearLayout, text: String, checked: Boolean, onChange: (Boolean) -> Unit): Switch = Switch(parent.context).apply {
        this.text = text
        isChecked = checked
        setTextColor(color(context, R.color.text))
        setPadding(0, dp(context, 8), 0, dp(context, 8))
        setOnCheckedChangeListener { _, v -> onChange(v) }
        parent.addView(this)
    }

    fun field(parent: LinearLayout, hint: String, value: String = "", type: Int = InputType.TYPE_CLASS_TEXT): EditText = EditText(parent.context).apply {
        this.hint = hint
        setText(value)
        inputType = type
        setSingleLine(true)
        setTextColor(color(context, R.color.text))
        parent.addView(this, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT))
    }

    fun weighted(v: View) {
        v.layoutParams = LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f)
    }
}
