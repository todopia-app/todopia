package com.todopia.feature.capture

import android.app.Activity
import android.app.KeyguardManager
import android.content.Intent
import android.content.res.ColorStateList
import android.graphics.Color
import android.graphics.drawable.GradientDrawable
import android.graphics.drawable.RippleDrawable
import android.os.Build
import android.os.Bundle
import android.os.Trace
import android.text.Editable
import android.text.InputType
import android.text.TextWatcher
import android.util.TypedValue
import android.view.Gravity
import android.view.HapticFeedbackConstants
import android.view.KeyEvent
import android.view.View
import android.view.ViewGroup
import android.view.WindowManager
import android.view.inputmethod.EditorInfo
import android.widget.EditText
import android.widget.FrameLayout
import android.widget.ImageButton
import android.widget.ImageView
import android.widget.LinearLayout
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat

/**
 * The capture window (spec §10): a translucent card with one text field and a ＋, over the lock screen, the keyboard
 * up in the first frame. Plain Views on `android.app.Activity`: no Compose, no AppCompat, no store, no network and
 * no user data in the start path (a palette from a cached SharedPreferences file is all it reads).
 *
 * Done saves and closes; ＋ saves, clears and stays; back, a tap outside, the keyboard going away or leaving the
 * screen close it — and save what was typed, because a thought lost is worse than a stray task.
 */
class CaptureActivity : Activity() {
    private lateinit var input: EditText
    private var contentShown = false
    private var awaitingDismiss = false
    private var imeShown = false
    private var imeRequested = false

    /** Set once the window decided to go: nothing is saved after it (the IME hiding while finishing must not save twice). */
    private var closed = false
    private val queue by lazy(LazyThreadSafetyMode.NONE) { CaptureQueue.of(this) }

    override fun onCreate(savedInstanceState: Bundle?) {
        Trace.beginSection(TRACE_START)
        try {
            super.onCreate(savedInstanceState)
            showOverLockScreen()
            noTransitions()
            keyboardUpInFirstFrame()
            WindowCompat.setDecorFitsSystemWindows(window, false)
            if (needsUnlock()) requestUnlock() else showInput()
        } finally {
            Trace.endSection()
        }
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        if (contentShown) focusInput()
    }

    override fun onWindowFocusChanged(hasFocus: Boolean) {
        super.onWindowFocusChanged(hasFocus)
        if (hasFocus && contentShown && !imeRequested) focusInput()
    }

    override fun onStop() {
        super.onStop()
        // Leaving the screen (home, screen off, another window) must not leave a capture window on the lock screen.
        if (contentShown && !awaitingDismiss && !closed && !isFinishing && !isChangingConfigurations) {
            // A failed write keeps the text on screen (the window stays; the next stop or Back tries again).
            if (commit() != Saved.Failed) close()
        }
    }

    @Suppress("OVERRIDE_DEPRECATION") // The framework's default back callback still dispatches here on every API.
    override fun onBackPressed() {
        closeKeepingDraft()
    }

    // region Unlock gate

    private fun needsUnlock(): Boolean {
        if (CaptureSettings.captureWithoutUnlocking(this)) return false
        return getSystemService(KeyguardManager::class.java)?.isKeyguardLocked == true
    }

    private fun requestUnlock() {
        awaitingDismiss = true
        val keyguard = getSystemService(KeyguardManager::class.java)
        if (keyguard == null) {
            close()
            return
        }
        keyguard.requestDismissKeyguard(
            this,
            object : KeyguardManager.KeyguardDismissCallback() {
                override fun onDismissSucceeded() = onDismissResult(succeeded = true)

                override fun onDismissCancelled() = onDismissResult(succeeded = false)

                override fun onDismissError() = onDismissResult(succeeded = false)
            }
        )
    }

    /** The unlock the "Capture without unlocking" setting asked for: the input appears only after it succeeded. */
    private fun onDismissResult(succeeded: Boolean) {
        awaitingDismiss = false
        if (succeeded) showInput() else close()
    }

    // endregion

    // region Window

    @Suppress("DEPRECATION") // ADJUST_RESIZE is how API 26-29 lift the card above the keyboard; 30+ read the insets.
    private fun keyboardUpInFirstFrame() {
        window.setSoftInputMode(
            WindowManager.LayoutParams.SOFT_INPUT_STATE_ALWAYS_VISIBLE or
                WindowManager.LayoutParams.SOFT_INPUT_ADJUST_RESIZE
        )
    }

    @Suppress("DEPRECATION") // The window flag is the only way to show over the lock screen on API 26.
    private fun showOverLockScreen() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O_MR1) {
            setShowWhenLocked(true)
        } else {
            window.addFlags(WindowManager.LayoutParams.FLAG_SHOW_WHEN_LOCKED)
        }
    }

    @Suppress("DEPRECATION") // overridePendingTransition is replaced by overrideActivityTransition on API 34.
    private fun noTransitions() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
            overrideActivityTransition(OVERRIDE_TRANSITION_OPEN, 0, 0)
            overrideActivityTransition(OVERRIDE_TRANSITION_CLOSE, 0, 0)
        } else {
            overridePendingTransition(0, 0)
        }
    }

    private fun close() {
        closed = true
        if (!isFinishing) finishAndRemoveTask()
    }

    // endregion

    // region Content

    private fun showInput() {
        val palette = CapturePalette.load(this)
        val density = resources.displayMetrics.density
        fun dp(value: Int) = (value * density + 0.5f).toInt()

        val root = FrameLayout(this)
        root.setBackgroundColor(Color.argb(if (palette.dark) SCRIM_DARK else SCRIM_LIGHT, 0, 0, 0))
        root.setOnClickListener { closeKeepingDraft() }

        val card = LinearLayout(this)
        card.orientation = LinearLayout.HORIZONTAL
        card.gravity = Gravity.CENTER_VERTICAL
        card.id = R.id.capture_card
        card.isClickable = true // A tap on the card is not a tap outside it.
        card.setPaddingRelative(dp(16), dp(6), dp(6), dp(6))
        card.elevation = dp(6).toFloat()
        card.background = GradientDrawable().apply {
            setColor(palette.card)
            setStroke(maxOf(1, dp(1) / 2), palette.border)
            cornerRadius = dp(palette.cornerRadiusDp + 4).toFloat()
        }
        val cardParams = FrameLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT,
            ViewGroup.LayoutParams.WRAP_CONTENT,
            Gravity.BOTTOM
        )
        cardParams.setMargins(dp(8), dp(8), dp(8), dp(8))
        root.addView(card, cardParams)

        input = EditText(this).apply {
            id = R.id.capture_input
            background = null
            hint = getString(R.string.capture_hint)
            contentDescription = getString(R.string.capture_hint)
            setTextColor(palette.foreground)
            setHintTextColor(palette.muted)
            highlightColor = (palette.brand and 0x00FFFFFF) or 0x40000000
            setTextSize(TypedValue.COMPLEX_UNIT_SP, TEXT_SP)
            inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_FLAG_CAP_SENTENCES
            maxLines = 1
            setHorizontallyScrolling(true)
            imeOptions =
                EditorInfo.IME_ACTION_DONE or EditorInfo.IME_FLAG_NO_EXTRACT_UI or EditorInfo.IME_FLAG_NO_FULLSCREEN
            importantForAutofill = View.IMPORTANT_FOR_AUTOFILL_NO
            minHeight = dp(44)
            setPaddingRelative(0, 0, dp(8), 0)
            setOnEditorActionListener { _, actionId, event ->
                val enter =
                    event != null && event.keyCode == KeyEvent.KEYCODE_ENTER && event.action == KeyEvent.ACTION_DOWN
                if (actionId == EditorInfo.IME_ACTION_DONE || enter) {
                    done()
                    true
                } else {
                    false
                }
            }
            addTextChangedListener(
                object : TextWatcher {
                    override fun beforeTextChanged(s: CharSequence?, start: Int, count: Int, after: Int) = Unit

                    override fun onTextChanged(s: CharSequence?, start: Int, before: Int, count: Int) = Unit

                    override fun afterTextChanged(s: Editable?) {
                        if (!s.isNullOrEmpty()) hint = getString(R.string.capture_hint)
                    }
                }
            )
        }
        card.addView(input, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
        tintCursor(palette.brand)

        val add = ImageButton(this).apply {
            id = R.id.capture_add_button
            val circle = GradientDrawable().apply {
                shape = GradientDrawable.OVAL
                setColor(palette.brand)
            }
            background =
                RippleDrawable(
                    ColorStateList.valueOf((palette.brandForeground and 0x00FFFFFF) or 0x33000000),
                    circle,
                    null
                )
            setImageResource(R.drawable.ic_capture_add)
            setColorFilter(palette.brandForeground)
            scaleType = ImageView.ScaleType.CENTER
            contentDescription = getString(R.string.capture_add)
            setOnClickListener { addAnother() }
        }
        card.addView(add, LinearLayout.LayoutParams(dp(44), dp(44)))

        ViewCompat.setOnApplyWindowInsetsListener(root) { view, insets ->
            val bars = insets.getInsets(WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout())
            val ime = insets.getInsets(WindowInsetsCompat.Type.ime())
            view.setPadding(bars.left, 0, bars.right, maxOf(bars.bottom, ime.bottom))
            onImeVisibilityChanged(insets.isVisible(WindowInsetsCompat.Type.ime()))
            WindowInsetsCompat.CONSUMED
        }
        setContentView(root)
        WindowCompat.getInsetsController(window, root).apply {
            isAppearanceLightNavigationBars = false
            isAppearanceLightStatusBars = false
        }
        contentShown = true
        focusInput()
    }

    private fun tintCursor(color: Int) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            input.textCursorDrawable?.mutate()?.setTint(color)
        }
    }

    private fun focusInput() {
        input.requestFocus()
        if (input.windowToken != null) {
            imeRequested = true
            WindowCompat.getInsetsController(window, input).show(WindowInsetsCompat.Type.ime())
        }
    }

    // endregion

    // region Saving

    private enum class Saved { Entry, Blank, Failed }

    /** Appends what is typed as one entry. Blank input appends nothing; a failed write keeps the text. */
    private fun commit(): Saved {
        if (closed) return Saved.Blank
        val title = cleanTitle(input.text.toString())
        if (title.isEmpty()) return Saved.Blank
        val entry = CaptureEntry(CaptureIds.uuidv7(), System.currentTimeMillis(), title)
        if (!queue.append(entry)) {
            input.hint = getString(R.string.capture_failed)
            return Saved.Failed
        }
        tick()
        Capture.saved(this)
        return Saved.Entry
    }

    /** The keyboard's Done: save and go. A write that failed stays open with the text kept. */
    private fun done() {
        if (commit() != Saved.Failed) close()
    }

    /** The ＋: save, clear, stay for the next task. */
    private fun addAnother() {
        if (commit() == Saved.Entry) {
            input.setText("")
            input.hint = getString(R.string.capture_hint_next)
        }
        input.requestFocus()
    }

    private fun closeKeepingDraft() {
        if (closed) return
        if (!contentShown || commit() != Saved.Failed) close()
    }

    private fun tick() {
        val constant = if (Build.VERSION.SDK_INT >=
            Build.VERSION_CODES.R
        ) {
            HapticFeedbackConstants.CONFIRM
        } else {
            HapticFeedbackConstants.KEYBOARD_TAP
        }
        input.performHapticFeedback(constant)
    }

    /** The keyboard hiding after it showed (back with the keyboard up) closes the window too: one back, not two. */
    internal fun onImeVisibilityChanged(visible: Boolean) {
        if (visible) {
            imeShown = true
        } else if (imeShown) {
            imeShown = false
            closeKeepingDraft()
        }
    }

    // endregion

    internal companion object {
        const val TRACE_START = "capture.start"
        private const val TEXT_SP = 17f
        private const val SCRIM_LIGHT = 0x59
        private const val SCRIM_DARK = 0x99
    }
}
