package com.teccarclub.preview;

import android.content.Context;
import android.graphics.Color;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.view.Gravity;
import android.view.View;
import android.widget.Button;
import android.widget.ScrollView;
import android.graphics.Canvas;
import android.graphics.Paint;
import android.graphics.Path;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.TextView;
import java.util.function.Consumer;
import org.json.JSONObject;

final class TecMapControls extends FrameLayout {
    private final Button sharing;
    private final Button skipCountdown;
    private final Button backup;
    private final Button satellite;
    private final Button theme;
    private final Button e85;
    private final Button radar;
    private final TextView status;
    private final TextView countdown;
    private final LinearLayout header;
    private final LinearLayout tools;
    private final ScrollView toolRail;
    private final LinearLayout actions;
    private final Consumer<String> action;

    TecMapControls(Context context, Consumer<String> action) {
        super(context);
        this.action = action;
        header = column(Gravity.TOP | Gravity.CENTER_HORIZONTAL, 12, 8);
        TextView title = label("Live Map", 16);
        title.setTypeface(null, Typeface.BOLD);
        title.setBackground(panel(0xeb181c24, 0xff536171));
        header.addView(title);
        status = label("", 13);
        status.setBackground(panel(0xea163329, 0xff406c5e));
        header.addView(status);
        countdown = label("", 27);
        countdown.setTypeface(null, Typeface.BOLD);
        countdown.setBackground(panel(0xea163329, 0xff406c5e));
        header.addView(countdown);
        skipCountdown = control("Go Live Now", "Go Live Now", "skip");
        skipCountdown.setBackground(panel(0xffa81925, 0xffe07073));
        skipCountdown.setVisibility(GONE);
        header.addView(skipCountdown);

        toolRail = new ScrollView(context);
        tools = new LinearLayout(context);
        tools.setOrientation(LinearLayout.VERTICAL);
        toolRail.addView(tools, new LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.WRAP_CONTENT));
        LayoutParams railBounds = new LayoutParams(dp(88), LayoutParams.WRAP_CONTENT, Gravity.TOP | Gravity.END);
        railBounds.setMarginEnd(dp(10));
        addView(toolRail, railBounds);
        tools.addView(control("RETURN", "Return to normal map view", "toggle-size"));
        tools.addView(control("+", "Zoom in", "zoom-in"));
        tools.addView(control("−", "Zoom out", "zoom-out"));
        tools.addView(control("◎", "Recenter and follow your location", "recenter"));
        satellite = control("Satellite", "Switch to Satellite", "satellite");
        tools.addView(satellite);
        theme = control("☀", "Switch to Daylight", "theme");
        tools.addView(theme);
        e85 = control("E85", "E85 stations", "e85");
        e85.setTextColor(Color.BLACK);
        tools.addView(e85);
        radar = control("Radar", "Weather radar", "radar");
        tools.addView(radar);
        Button alert = control("", "Alerts", "alert");
        alert.setBackground(panel(0xffffcf12, 0xffffe888));
        tools.addView(alert);

        actions = column(Gravity.BOTTOM | Gravity.CENTER_HORIZONTAL, 12, 12);
        actions.getLayoutParams().width = LayoutParams.MATCH_PARENT;
        backup = control("Use backup map", "Use backup map", "backup");
        actions.addView(backup);
        actions.addView(control("Who’s Live", "Who’s Live", "member-list"));
        sharing = control("Go Live", "Go Live", "share");
        sharing.setBackground(panel(0xffa81925, 0xffe07073));
        actions.addView(sharing, new LinearLayout.LayoutParams(LayoutParams.MATCH_PARENT, dp(48)));
    }

    void update(JSONObject controls, boolean useSatellite, boolean daylight) {
        setVisibility(controls == null ? GONE : VISIBLE);
        if (controls == null) return;
        setText(status, controls.optString("status"));
        String seconds = controls.optString("seconds");
        setText(countdown, seconds);
        countdown.setVisibility(seconds.isEmpty() ? GONE : VISIBLE);
        String shareAction = controls.optString("action", "Go Live");
        setText(sharing, shareAction);
        sharing.setContentDescription(shareAction);
        sharing.setEnabled(controls.optBoolean("enabled"));
        sharing.setAlpha(sharing.isEnabled() ? 1f : .55f);
        backup.setVisibility(controls.optBoolean("backup") ? VISIBLE : GONE);
        skipCountdown.setVisibility(controls.optBoolean("skip") ? VISIBLE : GONE);
        skipCountdown.setEnabled(controls.optBoolean("skipEnabled"));
        satellite.setContentDescription(useSatellite ? "Switch to Streets" : "Switch to Satellite");
        setText(satellite, useSatellite ? "Streets" : "Satellite");
        setText(theme, daylight ? "☾" : "☀");
        theme.setContentDescription(daylight ? "Switch to Night" : "Switch to Daylight");
        theme.setVisibility(useSatellite ? GONE : VISIBLE);
        e85.setBackground(panel(controls.optBoolean("e85") ? 0xffffa000 : 0xffffcf00, Color.BLACK));
        e85.setContentDescription(controls.optBoolean("e85") ? "Hide E85 stations" : "Show E85 stations");
        radar.setBackground(panel(controls.optBoolean("radar") ? 0xff19533b : 0xeb181c24, 0xff536171));
        radar.setContentDescription(controls.optBoolean("radar") ? "Hide weather radar" : "Show weather radar");
    }

    @Override protected void onMeasure(int width, int height) {
        super.onMeasure(width, height);
        // Constrain the tool rail to the space between the countdown and the live actions.
        int available = getMeasuredHeight() - header.getMeasuredHeight() - actions.getMeasuredHeight() - dp(36);
        toolRail.measure(MeasureSpec.makeMeasureSpec(dp(88), MeasureSpec.EXACTLY),
                MeasureSpec.makeMeasureSpec(Math.max(0, available), MeasureSpec.AT_MOST));
    }

    @Override protected void onLayout(boolean changed, int left, int top, int right, int bottom) {
        super.onLayout(changed, left, top, right, bottom);
        int y = header.getBottom() + dp(8);
        toolRail.layout(toolRail.getLeft(), y, toolRail.getRight(), y + toolRail.getMeasuredHeight());
    }

    int headerBottom() {
        return header.getBottom();
    }

    private static void setText(TextView view, String text) {
        if (!text.contentEquals(view.getText())) view.setText(text);
    }

    private LinearLayout column(int gravity, int horizontal, int vertical) {
        LinearLayout column = new LinearLayout(getContext());
        column.setGravity(Gravity.CENTER_HORIZONTAL);
        column.setOrientation(LinearLayout.VERTICAL);
        LayoutParams bounds = new LayoutParams(LayoutParams.WRAP_CONTENT, LayoutParams.WRAP_CONTENT, gravity);
        bounds.setMargins(dp(horizontal), dp(vertical), dp(horizontal), dp(vertical));
        addView(column, bounds);
        return column;
    }

    private TextView label(String text, int size) {
        TextView label = new TextView(getContext());
        label.setGravity(Gravity.CENTER);
        label.setTextColor(Color.WHITE);
        label.setTextSize(size);
        label.setPadding(dp(9), dp(4), dp(9), dp(4));
        label.setText(text);
        return label;
    }

    private Button control(String text, String description, String command) {
        Button button = "alert".equals(command) ? new AlertButton(getContext()) : new Button(getContext());
        button.setAllCaps(false);
        button.setText(text);
        button.setContentDescription(description);
        button.setTextColor(Color.WHITE);
        button.setTextSize(14);
        button.setMinimumHeight(dp(44));
        button.setMinimumWidth(dp(48));
        button.setPadding(dp(8), 0, dp(8), 0);
        button.setBackground(panel(0xeb181c24, 0xff536171));
        button.setOnClickListener(view -> action.accept(command));
        LinearLayout.LayoutParams bounds = new LinearLayout.LayoutParams(LayoutParams.MATCH_PARENT, dp(44));
        bounds.bottomMargin = dp(4);
        button.setLayoutParams(bounds);
        return button;
    }

    private static final class AlertButton extends Button {
        private final Paint ink = new Paint(Paint.ANTI_ALIAS_FLAG);
        private final Path triangle = new Path();
        AlertButton(Context context) {
            super(context);
            triangle.moveTo(0, -14);
            triangle.lineTo(15, 12);
            triangle.lineTo(-15, 12);
            triangle.close();
            ink.setStrokeCap(Paint.Cap.ROUND);
        }
        @Override protected void onDraw(Canvas canvas) {
            super.onDraw(canvas);
            canvas.save();
            canvas.translate(getWidth() / 2f, getHeight() / 2f);
            float density = getResources().getDisplayMetrics().density;
            canvas.scale(density, density);
            ink.setColor(0xffcf1321);
            canvas.drawPath(triangle, ink);
            ink.setColor(0xfffff6ce);
            ink.setStrokeWidth(3);
            canvas.drawLine(0, -5, 0, 2, ink);
            canvas.drawCircle(0, 7, 1.6f, ink);
            canvas.restore();
        }
    }

    private GradientDrawable panel(int fill, int stroke) {
        GradientDrawable background = new GradientDrawable();
        background.setColor(fill);
        background.setStroke(dp(1), stroke);
        background.setCornerRadius(dp(7));
        return background;
    }

    private int dp(int value) {
        return Math.round(value * getResources().getDisplayMetrics().density);
    }
}
