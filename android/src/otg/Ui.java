package otg;

import android.animation.ValueAnimator;
import android.content.Context;
import android.content.res.ColorStateList;
import android.graphics.Color;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.graphics.drawable.RippleDrawable;
import android.text.InputType;
import android.text.TextUtils;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.widget.EditText;
import android.widget.ImageButton;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.ProgressBar;
import android.widget.ScrollView;
import android.widget.TextView;

/** Design tokens and the small widget kit shared by every screen (phone, tablet and Wear OS). */
final class Ui {
    // Colour tokens: the same dark teal identity as the web client, defined once.
    static final int BG = Color.rgb(16, 26, 28);
    static final int SURFACE = Color.rgb(24, 36, 39);
    static final int SURFACE_2 = Color.rgb(33, 48, 51);
    static final int BORDER = Color.rgb(48, 68, 70);
    static final int TEXT = Color.rgb(232, 242, 238);
    static final int MUTED = Color.rgb(160, 182, 178);
    static final int ACCENT = Color.rgb(122, 224, 184);
    static final int ACCENT_INK = Color.rgb(10, 36, 28);
    static final int ACCENT_SOFT = Color.rgb(30, 62, 54);
    static final int USER = Color.rgb(28, 78, 64);
    static final int WARN = Color.rgb(240, 192, 92);
    static final int WARN_LINE = Color.rgb(122, 100, 52);
    static final int BUSY = Color.rgb(112, 186, 245);
    static final int DANGER = Color.rgb(242, 124, 112);
    static final int DANGER_BG = Color.rgb(64, 30, 30);
    static final int DANGER_LINE = Color.rgb(128, 62, 58);

    // Spacing scale (dp): 4 · 8 · 12 · 16 · 24. Radii: 12 for controls, 16 for cards.
    static final int S1 = 4, S2 = 8, S3 = 12, S4 = 16, S6 = 24, RADIUS = 12, RADIUS_CARD = 16, TOUCH = 48;

    static final int FILLED = 0, TONAL = 1, OUTLINE = 2, DANGER_STYLE = 3, GHOST = 4;

    final Context context;
    final boolean wear;

    Ui(Context context, boolean wear) { this.context = context; this.wear = wear; }

    int dp(float value) { return Math.round(value * context.getResources().getDisplayMetrics().density); }

    static boolean animations() { return ValueAnimator.areAnimatorsEnabled(); }

    TextView text(CharSequence value, int color, float size) {
        TextView label = new TextView(context);
        label.setText(value); label.setTextColor(color); label.setTextSize(size);
        return label;
    }

    TextView strong(CharSequence value, int color, float size) {
        TextView label = text(value, color, size);
        label.setTypeface(Typeface.create("sans-serif-medium", Typeface.NORMAL));
        return label;
    }

    TextView line(CharSequence value, int color, float size) {
        TextView label = text(value, color, size);
        label.setSingleLine(true); label.setEllipsize(TextUtils.TruncateAt.END);
        return label;
    }

    TextView mono(CharSequence value, int color, float size) {
        TextView label = text(value, color, size);
        label.setTypeface(Typeface.MONOSPACE);
        return label;
    }

    GradientDrawable rounded(int color, int stroke, float radius) {
        GradientDrawable background = new GradientDrawable();
        background.setColor(color); background.setCornerRadius(dp(radius));
        if (stroke != 0) background.setStroke(Math.max(1, dp(1)), stroke);
        return background;
    }

    RippleDrawable ripple(int color, int stroke, float radius) {
        return new RippleDrawable(ColorStateList.valueOf(Color.argb(40, 255, 255, 255)), rounded(color, stroke, radius), rounded(Color.WHITE, 0, radius));
    }

    int drawable(String name) { return context.getResources().getIdentifier(name, "drawable", context.getPackageName()); }

    ImageView icon(String name, int tint, int size) {
        ImageView view = new ImageView(context);
        view.setImageResource(drawable(name));
        view.setImageTintList(ColorStateList.valueOf(tint));
        view.setLayoutParams(new LinearLayout.LayoutParams(dp(size), dp(size)));
        return view;
    }

    ImageButton iconButton(String icon, String description, Runnable click, int tint, int background, int size) {
        ImageButton button = new ImageButton(context);
        button.setImageResource(drawable(icon));
        button.setImageTintList(ColorStateList.valueOf(tint));
        button.setScaleType(ImageView.ScaleType.CENTER_INSIDE);
        int inset = dp(Math.max(8, (size - 22) / 2f));
        button.setPadding(inset, inset, inset, inset);
        button.setContentDescription(description);
        button.setTooltipText(description);
        button.setBackground(ripple(background, 0, size / 2f));
        button.setOnClickListener(view -> click.run());
        button.setLayoutParams(new LinearLayout.LayoutParams(dp(size), dp(size)));
        return button;
    }

    LinearLayout row() {
        LinearLayout row = new LinearLayout(context);
        row.setOrientation(LinearLayout.HORIZONTAL); row.setGravity(Gravity.CENTER_VERTICAL);
        return row;
    }

    LinearLayout column() {
        LinearLayout column = new LinearLayout(context);
        column.setOrientation(LinearLayout.VERTICAL);
        return column;
    }

    /** Text button with an optional leading Lucide icon. Height is always a full touch target. */
    LinearLayout button(String label, int style, String icon, Runnable click) {
        int ink = style == FILLED ? ACCENT_INK : style == TONAL ? ACCENT : style == DANGER_STYLE ? DANGER : style == GHOST ? MUTED : TEXT;
        int fill = style == FILLED ? ACCENT : style == TONAL ? ACCENT_SOFT : style == OUTLINE ? SURFACE_2 : Color.TRANSPARENT;
        int stroke = style == OUTLINE ? BORDER : style == DANGER_STYLE ? DANGER_LINE : 0;
        LinearLayout button = row();
        button.setGravity(Gravity.CENTER);
        button.setMinimumHeight(dp(TOUCH));
        button.setPadding(dp(S4), dp(S2), dp(S4), dp(S2));
        button.setBackground(ripple(fill, stroke, RADIUS));
        button.setClickable(true); button.setFocusable(true);
        button.setContentDescription(label);
        button.setOnClickListener(view -> click.run());
        if (icon != null) {
            ImageView glyph = icon(icon, ink, 18);
            ((LinearLayout.LayoutParams) glyph.getLayoutParams()).setMarginEnd(dp(S2));
            button.addView(glyph);
        }
        TextView text = strong(label, ink, wear ? 14 : 15);
        text.setGravity(Gravity.CENTER);
        text.setMaxLines(3); text.setEllipsize(TextUtils.TruncateAt.END);
        button.addView(text, new LinearLayout.LayoutParams(-2, -2));
        return button;
    }

    static void enable(View view, boolean enabled) {
        view.setEnabled(enabled);
        if (view instanceof ViewGroup) {
            ViewGroup group = (ViewGroup) view;
            for (int i = 0; i < group.getChildCount(); i++) enable(group.getChildAt(i), enabled);
        }
    }

    /** Scroll container without the stock chrome: thin fading thumb, tinted edge effect. */
    ScrollView scroller() {
        ScrollView scroll = new ScrollView(context);
        scroll.setFillViewport(true);
        scroll.setVerticalScrollBarEnabled(!wear);
        scroll.setScrollBarStyle(View.SCROLLBARS_INSIDE_OVERLAY);
        scroll.setScrollBarSize(dp(3));
        scroll.setScrollbarFadingEnabled(true);
        scroll.setVerticalScrollbarThumbDrawable(rounded(BORDER, 0, 2));
        scroll.setEdgeEffectColor(BORDER);
        scroll.setClipToPadding(false);
        if (wear) { scroll.setFocusable(true); scroll.setFocusableInTouchMode(true); }
        return scroll;
    }

    View spinner(int tint, int size) {
        if (!animations()) return icon("otg_loader", tint, size);
        ProgressBar bar = new ProgressBar(context, null, android.R.attr.progressBarStyleSmall);
        bar.setIndeterminateTintList(ColorStateList.valueOf(tint));
        bar.setLayoutParams(new LinearLayout.LayoutParams(dp(size), dp(size)));
        return bar;
    }

    EditText input(String hint, String value, boolean multi) {
        EditText field = new EditText(context);
        field.setHint(hint); field.setText(value);
        field.setTextColor(TEXT); field.setHintTextColor(MUTED);
        field.setTextSize(wear ? 14 : 15);
        field.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_FLAG_CAP_SENTENCES | (multi ? InputType.TYPE_TEXT_FLAG_MULTI_LINE : 0));
        if (multi) field.setMaxLines(wear ? 3 : 6);
        field.setMinHeight(dp(TOUCH));
        field.setPadding(dp(S3), dp(S2), dp(S3), dp(S2));
        field.setBackground(rounded(BG, BORDER, RADIUS));
        return field;
    }

    static LinearLayout.LayoutParams fill(int top, int bottom) {
        LinearLayout.LayoutParams params = new LinearLayout.LayoutParams(-1, -2);
        params.setMargins(0, top, 0, bottom);
        return params;
    }

    static LinearLayout.LayoutParams weight() { return new LinearLayout.LayoutParams(0, -2, 1); }
}
