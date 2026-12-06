package de.halcyon.browser;

import android.Manifest;
import android.app.Activity;
import android.app.AlertDialog;
import android.app.DownloadManager;
import android.app.SearchManager;
import android.content.ActivityNotFoundException;
import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.Context;
import android.content.DialogInterface;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.content.res.ColorStateList;
import android.graphics.Bitmap;
import android.graphics.Color;
import android.graphics.Typeface;
import android.graphics.drawable.ColorDrawable;
import android.graphics.drawable.GradientDrawable;
import android.graphics.drawable.RippleDrawable;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Environment;
import android.os.Handler;
import android.os.Looper;
import android.os.Message;
import android.os.SystemClock;
import android.text.Editable;
import android.text.TextUtils;
import android.text.TextWatcher;
import android.text.format.DateUtils;
import android.text.format.Formatter;
import android.util.Patterns;
import android.view.Gravity;
import android.view.KeyEvent;
import android.view.Menu;
import android.view.MenuItem;
import android.view.View;
import android.view.ViewGroup;
import android.view.inputmethod.EditorInfo;
import android.view.inputmethod.InputMethodManager;
import android.webkit.CookieManager;
import android.webkit.DownloadListener;
import android.webkit.GeolocationPermissions;
import android.webkit.PermissionRequest;
import android.webkit.URLUtil;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebStorage;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.AdapterView;
import android.widget.ArrayAdapter;
import android.widget.EditText;
import android.widget.FrameLayout;
import android.widget.ImageButton;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.ListView;
import android.widget.PopupMenu;
import android.widget.ProgressBar;
import android.widget.ScrollView;
import android.widget.Spinner;
import android.widget.Switch;
import android.widget.TextView;
import android.widget.Toast;

import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.net.URISyntaxException;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.regex.Matcher;

/**
 * Halcyon for Android: a tabbed browser on Android System WebView with a calm start page,
 * tracker blocking and a break reminder. The whole UI is built in code (no layout XML).
 */
public class MainActivity extends Activity {

    private static final int BG = 0xFF0B1020, BAR = 0xFF111729, FIELD = 0xFF1C2338, TEXT = 0xFFE8ECF5,
            MUTED = 0xFF8C96AD, ACCENT = 0xFF5EEAD4, ACCENT_INK = 0xFF062B27;
    private static final int REQ_FILE = 1, REQ_STORAGE = 2;
    private static final long TICK_MS = 30_000L;
    /** Away from the app this long counts as a real break: the reminder starts counting again. */
    private static final long NATURAL_BREAK_MS = 5 * 60_000L;

    /** One browser tab. */
    static final class Tab {
        WebView web;
        String url;
        String title;
        Bitmap icon;
        int progress = 100;
        boolean desktop;
        /** URL of a restored tab that has not been loaded yet (loaded when first shown). */
        String pendingUrl;
        /** The tab that opened this one: closing this tab with Back returns there. */
        Tab parent;
        final AtomicInteger blocked = new AtomicInteger();
    }

    private Store store;
    private Web web = Web.empty();
    private volatile boolean blockTrackers;
    private String defaultUserAgent;

    private final ArrayList<Tab> tabs = new ArrayList<>();
    private Tab current;
    private final Handler handler = new Handler(Looper.getMainLooper());

    private FrameLayout content;
    private EditText urlField;
    private ImageButton reloadBtn, backBtn, forwardBtn, menuBtn, calmBtn;
    private TextView tabsBtn;
    private ProgressBar progress;
    private LinearLayout findBar;
    private EditText findField;
    private TextView findCount;
    private FrameLayout switcher;
    private LinearLayout switcherList;
    private TextView switcherTitle;
    private FrameLayout fullscreen;
    private View customView;
    private WebChromeClient.CustomViewCallback customCallback;
    private ValueCallback<Uri[]> fileCallback;
    private String[] pendingDownload;

    private long activeMs, lastTick, pausedAt;
    private boolean breakShowing;

    // =====================================================================================
    // Lifecycle
    // =====================================================================================

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        store = new Store(this);
        blockTrackers = store.blockTrackers();
        defaultUserAgent = WebSettings.getDefaultUserAgent(this);
        try {
            web = Web.withBlocklist(new InputStreamReader(getAssets().open("blocklist.txt"), "UTF-8"));
        } catch (IOException e) {
            web = Web.empty();
        }
        buildUi();

        if (store.restoreTabs()) {
            List<String> urls = store.session();
            for (String u : urls) {
                Tab t = newTab(null, false, null);
                t.url = Web.isStart(u) ? Web.startUrl(store.engine(), null) : u;
                t.pendingUrl = t.url;
                t.title = Web.isStart(u) ? "New tab" : Web.display(u);
            }
            if (!tabs.isEmpty()) select(tabs.get(Math.max(0, Math.min(store.sessionActive(), tabs.size() - 1))));
        }
        if (!handleIntent(getIntent()) && tabs.isEmpty()) newTab(Web.startUrl(store.engine(), null), true, null);
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        handleIntent(intent);
    }

    @Override
    protected void onResume() {
        super.onResume();
        if (current != null) current.web.onResume();
        long now = SystemClock.elapsedRealtime();
        if (pausedAt > 0 && now - pausedAt > NATURAL_BREAK_MS) activeMs = 0;
        lastTick = now;
        handler.removeCallbacks(breakTick);
        handler.postDelayed(breakTick, TICK_MS);
    }

    @Override
    protected void onPause() {
        super.onPause();
        long now = SystemClock.elapsedRealtime();
        activeMs += now - lastTick;
        lastTick = now;
        pausedAt = now;
        handler.removeCallbacks(breakTick);
        if (current != null) current.web.onPause();
        saveSession();
    }

    @Override
    protected void onDestroy() {
        handler.removeCallbacksAndMessages(null);
        for (Tab t : tabs) t.web.destroy();
        tabs.clear();
        super.onDestroy();
    }

    @Override
    public void onBackPressed() {
        if (customView != null) {
            hideCustomView();
        } else if (switcher.getVisibility() == View.VISIBLE) {
            switcher.setVisibility(View.GONE);
        } else if (findBar.getVisibility() == View.VISIBLE) {
            closeFind();
        } else if (urlField.hasFocus()) {
            urlField.clearFocus();
            hideKeyboard(urlField);
        } else if (current != null && current.web.canGoBack()) {
            current.web.goBack();
        } else if (current != null && current.parent != null && tabs.contains(current.parent)) {
            closeTab(current);
        } else {
            moveTaskToBack(true);
        }
    }

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        if (requestCode == REQ_FILE && fileCallback != null) {
            fileCallback.onReceiveValue(WebChromeClient.FileChooserParams.parseResult(resultCode, data));
            fileCallback = null;
            return;
        }
        super.onActivityResult(requestCode, resultCode, data);
    }

    @Override
    public void onRequestPermissionsResult(int requestCode, String[] permissions, int[] results) {
        if (requestCode == REQ_STORAGE && pendingDownload != null) {
            String[] d = pendingDownload;
            pendingDownload = null;
            if (results.length > 0 && results[0] == PackageManager.PERMISSION_GRANTED) startDownload(d[0], d[1], d[2], d[3]);
            else toast("Downloads need storage access on this Android version");
        }
    }

    private void saveSession() {
        List<String> urls = new ArrayList<>();
        for (Tab t : tabs) if (t.url != null && !t.url.startsWith("about:")) urls.add(t.url);
        store.saveSession(urls, Math.max(0, tabs.indexOf(current)));
    }

    /** Links from other apps (VIEW), shared text (SEND) and web searches. Returns true if a tab was opened. */
    private boolean handleIntent(Intent intent) {
        if (intent == null || intent.getAction() == null) return false;
        String action = intent.getAction();
        if (Intent.ACTION_VIEW.equals(action) && intent.getData() != null) {
            String scheme = intent.getData().getScheme();
            if ("http".equalsIgnoreCase(scheme) || "https".equalsIgnoreCase(scheme)) {
                newTab(intent.getData().toString(), true, null);
                return true;
            }
        } else if (Intent.ACTION_SEND.equals(action)) {
            String text = intent.getStringExtra(Intent.EXTRA_TEXT);
            if (text != null && !text.trim().isEmpty()) {
                Matcher m = Patterns.WEB_URL.matcher(text);
                String url = m.find() ? Web.toUrl(m.group(), store.engine()) : Web.searchUrl(text.trim(), store.engine());
                newTab(url, true, null);
                return true;
            }
        } else if (Intent.ACTION_WEB_SEARCH.equals(action)) {
            String q = intent.getStringExtra(SearchManager.QUERY);
            if (q != null && !q.trim().isEmpty()) {
                newTab(Web.toUrl(q, store.engine()), true, null);
                return true;
            }
        }
        return false;
    }

    // =====================================================================================
    // UI
    // =====================================================================================

    private int dp(float v) {
        return (int) (v * getResources().getDisplayMetrics().density + 0.5f);
    }

    private static GradientDrawable rounded(int color, float radiusPx) {
        GradientDrawable g = new GradientDrawable();
        g.setColor(color);
        g.setCornerRadius(radiusPx);
        return g;
    }

    private ImageButton iconButton(int icon, int color, String description, View.OnClickListener click) {
        ImageButton b = new ImageButton(this);
        b.setImageDrawable(new Icon(icon, color, dp(24)));
        b.setBackground(new RippleDrawable(ColorStateList.valueOf(0x33FFFFFF), null, null));
        b.setContentDescription(description);
        b.setOnClickListener(click);
        b.setPadding(dp(12), dp(12), dp(12), dp(12));
        return b;
    }

    private void setButtonEnabled(ImageButton b, boolean enabled) {
        b.setEnabled(enabled);
        b.setAlpha(enabled ? 1f : 0.3f);
    }

    private void buildUi() {
        FrameLayout root = new FrameLayout(this);
        root.setBackgroundColor(BG);

        LinearLayout column = new LinearLayout(this);
        column.setOrientation(LinearLayout.VERTICAL);

        // --- top bar: calm tools, address field, reload ---
        LinearLayout top = new LinearLayout(this);
        top.setOrientation(LinearLayout.HORIZONTAL);
        top.setGravity(Gravity.CENTER_VERTICAL);
        top.setBackgroundColor(BAR);
        top.setPadding(dp(4), dp(6), dp(4), dp(6));
        calmBtn = iconButton(Icon.LEAF, ACCENT, "Calm tools", new View.OnClickListener() {
            @Override
            public void onClick(View v) {
                showCalmMenu();
            }
        });
        top.addView(calmBtn, new LinearLayout.LayoutParams(dp(48), dp(48)));

        urlField = new EditText(this);
        urlField.setSingleLine(true);
        urlField.setTextColor(TEXT);
        urlField.setHintTextColor(MUTED);
        urlField.setHint("Search or type web address");
        urlField.setTextSize(15);
        urlField.setImeOptions(EditorInfo.IME_ACTION_GO | EditorInfo.IME_FLAG_NO_EXTRACT_UI);
        urlField.setInputType(android.text.InputType.TYPE_CLASS_TEXT | android.text.InputType.TYPE_TEXT_VARIATION_URI);
        urlField.setBackground(rounded(FIELD, dp(22)));
        urlField.setPadding(dp(16), 0, dp(16), 0);
        urlField.setSelectAllOnFocus(true);
        urlField.setOnEditorActionListener(new TextView.OnEditorActionListener() {
            @Override
            public boolean onEditorAction(TextView v, int actionId, KeyEvent event) {
                boolean enter = event != null && event.getKeyCode() == KeyEvent.KEYCODE_ENTER && event.getAction() == KeyEvent.ACTION_DOWN;
                if (actionId == EditorInfo.IME_ACTION_GO || enter) {
                    go(urlField.getText().toString());
                    return true;
                }
                return false;
            }
        });
        urlField.setOnFocusChangeListener(new View.OnFocusChangeListener() {
            @Override
            public void onFocusChange(View v, boolean hasFocus) {
                if (current == null) return;
                if (hasFocus) {
                    urlField.setText(Web.isStart(current.url) || current.url == null ? "" : current.url);
                    urlField.selectAll();
                } else {
                    urlField.setText(Web.display(current.url));
                }
            }
        });
        top.addView(urlField, new LinearLayout.LayoutParams(0, dp(44), 1f));

        reloadBtn = iconButton(Icon.RELOAD, TEXT, "Reload", new View.OnClickListener() {
            @Override
            public void onClick(View v) {
                if (current == null) return;
                if (current.progress < 100) current.web.stopLoading();
                else current.web.reload();
            }
        });
        top.addView(reloadBtn, new LinearLayout.LayoutParams(dp(48), dp(48)));
        column.addView(top);

        progress = new ProgressBar(this, null, android.R.attr.progressBarStyleHorizontal);
        progress.setMax(100);
        progress.setProgressTintList(ColorStateList.valueOf(ACCENT));
        progress.setProgressBackgroundTintList(ColorStateList.valueOf(BAR));
        progress.setVisibility(View.INVISIBLE);
        LinearLayout.LayoutParams plp = new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(3));
        plp.topMargin = -dp(1);
        column.addView(progress, plp);

        buildFindBar();
        column.addView(findBar);

        content = new FrameLayout(this);
        column.addView(content, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f));

        // --- bottom bar: back, forward, home, tabs, menu ---
        LinearLayout bottom = new LinearLayout(this);
        bottom.setOrientation(LinearLayout.HORIZONTAL);
        bottom.setBackgroundColor(BAR);
        backBtn = iconButton(Icon.BACK, TEXT, "Back", new View.OnClickListener() {
            @Override
            public void onClick(View v) {
                if (current != null && current.web.canGoBack()) current.web.goBack();
            }
        });
        forwardBtn = iconButton(Icon.FORWARD, TEXT, "Forward", new View.OnClickListener() {
            @Override
            public void onClick(View v) {
                if (current != null && current.web.canGoForward()) current.web.goForward();
            }
        });
        ImageButton homeBtn = iconButton(Icon.HOME, TEXT, "Start page", new View.OnClickListener() {
            @Override
            public void onClick(View v) {
                if (current != null) current.web.loadUrl(Web.startUrl(store.engine(), null));
            }
        });
        FrameLayout tabsBox = new FrameLayout(this);
        tabsBox.setBackground(new RippleDrawable(ColorStateList.valueOf(0x33FFFFFF), null, null));
        tabsBox.setContentDescription("Tabs");
        tabsBox.setOnClickListener(new View.OnClickListener() {
            @Override
            public void onClick(View v) {
                showSwitcher();
            }
        });
        tabsBtn = new TextView(this);
        tabsBtn.setTextColor(TEXT);
        tabsBtn.setTextSize(12);
        tabsBtn.setTypeface(Typeface.DEFAULT_BOLD);
        tabsBtn.setGravity(Gravity.CENTER);
        GradientDrawable tabsBorder = rounded(Color.TRANSPARENT, dp(5));
        tabsBorder.setStroke(dp(2), TEXT);
        tabsBtn.setBackground(tabsBorder);
        tabsBox.addView(tabsBtn, new FrameLayout.LayoutParams(dp(22), dp(22), Gravity.CENTER));
        menuBtn = iconButton(Icon.MENU, TEXT, "Menu", new View.OnClickListener() {
            @Override
            public void onClick(View v) {
                showMenu();
            }
        });
        View[] buttons = {backBtn, forwardBtn, homeBtn, tabsBox, menuBtn};
        for (View b : buttons) bottom.addView(b, new LinearLayout.LayoutParams(0, dp(52), 1f));
        column.addView(bottom);

        root.addView(column);
        buildSwitcher();
        root.addView(switcher);
        fullscreen = new FrameLayout(this);
        fullscreen.setBackgroundColor(Color.BLACK);
        fullscreen.setVisibility(View.GONE);
        root.addView(fullscreen);
        setContentView(root);
    }

    private void buildFindBar() {
        findBar = new LinearLayout(this);
        findBar.setOrientation(LinearLayout.HORIZONTAL);
        findBar.setGravity(Gravity.CENTER_VERTICAL);
        findBar.setBackgroundColor(BAR);
        findBar.setPadding(dp(12), 0, dp(4), dp(4));
        findBar.setVisibility(View.GONE);
        findField = new EditText(this);
        findField.setSingleLine(true);
        findField.setHint("Find in page");
        findField.setTextColor(TEXT);
        findField.setHintTextColor(MUTED);
        findField.setTextSize(15);
        findField.setBackground(rounded(FIELD, dp(18)));
        findField.setPadding(dp(14), 0, dp(14), 0);
        findField.addTextChangedListener(new TextWatcher() {
            @Override
            public void beforeTextChanged(CharSequence s, int start, int count, int after) {
            }

            @Override
            public void onTextChanged(CharSequence s, int start, int before, int count) {
            }

            @Override
            public void afterTextChanged(Editable s) {
                if (current != null) current.web.findAllAsync(s.toString());
            }
        });
        findBar.addView(findField, new LinearLayout.LayoutParams(0, dp(38), 1f));
        findCount = new TextView(this);
        findCount.setTextColor(MUTED);
        findCount.setPadding(dp(10), 0, dp(4), 0);
        findBar.addView(findCount);
        findBar.addView(iconButton(Icon.UP, TEXT, "Previous match", new View.OnClickListener() {
            @Override
            public void onClick(View v) {
                if (current != null) current.web.findNext(false);
            }
        }), new LinearLayout.LayoutParams(dp(44), dp(44)));
        findBar.addView(iconButton(Icon.DOWN, TEXT, "Next match", new View.OnClickListener() {
            @Override
            public void onClick(View v) {
                if (current != null) current.web.findNext(true);
            }
        }), new LinearLayout.LayoutParams(dp(44), dp(44)));
        findBar.addView(iconButton(Icon.CLOSE, TEXT, "Close find", new View.OnClickListener() {
            @Override
            public void onClick(View v) {
                closeFind();
            }
        }), new LinearLayout.LayoutParams(dp(44), dp(44)));
    }

    private void buildSwitcher() {
        switcher = new FrameLayout(this);
        switcher.setBackgroundColor(BG);
        switcher.setVisibility(View.GONE);
        switcher.setClickable(true);
        LinearLayout col = new LinearLayout(this);
        col.setOrientation(LinearLayout.VERTICAL);

        LinearLayout head = new LinearLayout(this);
        head.setGravity(Gravity.CENTER_VERTICAL);
        head.setBackgroundColor(BAR);
        head.setPadding(dp(16), dp(8), dp(8), dp(8));
        switcherTitle = new TextView(this);
        switcherTitle.setTextColor(TEXT);
        switcherTitle.setTextSize(18);
        switcherTitle.setTypeface(Typeface.DEFAULT_BOLD);
        head.addView(switcherTitle, new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f));
        TextView closeAll = pill("Close all", false);
        closeAll.setOnClickListener(new View.OnClickListener() {
            @Override
            public void onClick(View v) {
                for (Tab t : new ArrayList<>(tabs)) closeTab(t);
                switcher.setVisibility(View.GONE);
            }
        });
        head.addView(closeAll);
        TextView add = pill("+ New tab", true);
        add.setOnClickListener(new View.OnClickListener() {
            @Override
            public void onClick(View v) {
                switcher.setVisibility(View.GONE);
                newTab(Web.startUrl(store.engine(), null), true, null);
            }
        });
        LinearLayout.LayoutParams alp = new LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        alp.leftMargin = dp(8);
        head.addView(add, alp);
        col.addView(head);

        ScrollView scroll = new ScrollView(this);
        switcherList = new LinearLayout(this);
        switcherList.setOrientation(LinearLayout.VERTICAL);
        switcherList.setPadding(dp(12), dp(8), dp(12), dp(24));
        scroll.addView(switcherList);
        col.addView(scroll, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f));
        switcher.addView(col);
    }

    private TextView pill(String text, boolean primary) {
        TextView t = new TextView(this);
        t.setText(text);
        t.setTextSize(14);
        t.setTextColor(primary ? ACCENT_INK : TEXT);
        t.setTypeface(primary ? Typeface.DEFAULT_BOLD : Typeface.DEFAULT);
        t.setPadding(dp(16), dp(9), dp(16), dp(9));
        t.setBackground(new RippleDrawable(ColorStateList.valueOf(0x33FFFFFF), rounded(primary ? ACCENT : FIELD, dp(20)), null));
        return t;
    }

    private void showSwitcher() {
        closeFind();
        renderSwitcher();
        switcher.setVisibility(View.VISIBLE);
    }

    private void renderSwitcher() {
        switcherList.removeAllViews();
        switcherTitle.setText(tabs.size() == 1 ? "1 tab" : tabs.size() + " tabs");
        for (final Tab t : tabs) {
            LinearLayout card = new LinearLayout(this);
            card.setGravity(Gravity.CENTER_VERTICAL);
            card.setPadding(dp(14), dp(10), dp(4), dp(10));
            GradientDrawable bg = rounded(FIELD, dp(16));
            if (t == current) bg.setStroke(dp(2), ACCENT);
            card.setBackground(new RippleDrawable(ColorStateList.valueOf(0x22FFFFFF), bg, null));
            card.setOnClickListener(new View.OnClickListener() {
                @Override
                public void onClick(View v) {
                    select(t);
                    switcher.setVisibility(View.GONE);
                }
            });
            card.addView(favicon(t), new LinearLayout.LayoutParams(dp(28), dp(28)));

            LinearLayout texts = new LinearLayout(this);
            texts.setOrientation(LinearLayout.VERTICAL);
            texts.setPadding(dp(12), 0, dp(4), 0);
            TextView title = new TextView(this);
            title.setText(Web.isStart(t.url) ? "New tab" : (TextUtils.isEmpty(t.title) ? Web.display(t.url) : t.title));
            title.setTextColor(TEXT);
            title.setTextSize(15);
            title.setSingleLine(true);
            title.setEllipsize(TextUtils.TruncateAt.END);
            if (t == current) title.setTypeface(Typeface.DEFAULT_BOLD);
            TextView host = new TextView(this);
            host.setText(Web.isStart(t.url) ? "Start page" : Web.display(t.url));
            host.setTextColor(MUTED);
            host.setTextSize(12);
            host.setSingleLine(true);
            texts.addView(title);
            texts.addView(host);
            card.addView(texts, new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f));

            card.addView(iconButton(Icon.CLOSE, MUTED, "Close tab", new View.OnClickListener() {
                @Override
                public void onClick(View v) {
                    closeTab(t);
                }
            }), new LinearLayout.LayoutParams(dp(44), dp(44)));
            LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
            lp.topMargin = dp(8);
            switcherList.addView(card, lp);
        }
    }

    private View favicon(Tab t) {
        if (t.icon != null) {
            ImageView iv = new ImageView(this);
            iv.setImageBitmap(t.icon);
            return iv;
        }
        TextView letter = new TextView(this);
        String name = Web.isStart(t.url) ? "H" : Web.display(t.url);
        letter.setText(name.isEmpty() ? "•" : name.substring(0, 1).toUpperCase(Locale.ROOT));
        letter.setGravity(Gravity.CENTER);
        letter.setTextColor(Web.isStart(t.url) ? ACCENT_INK : TEXT);
        letter.setTypeface(Typeface.DEFAULT_BOLD);
        letter.setBackground(rounded(Web.isStart(t.url) ? ACCENT : 0xFF2C3550, dp(8)));
        return letter;
    }

    private void updateBar() {
        if (current == null) return;
        if (!urlField.hasFocus()) urlField.setText(Web.display(current.url));
        setButtonEnabled(backBtn, current.web.canGoBack() || (current.parent != null && tabs.contains(current.parent)));
        setButtonEnabled(forwardBtn, current.web.canGoForward());
        reloadBtn.setImageDrawable(new Icon(current.progress < 100 ? Icon.CLOSE : Icon.RELOAD, TEXT, dp(24)));
        reloadBtn.setContentDescription(current.progress < 100 ? "Stop" : "Reload");
        progress.setProgress(current.progress);
        progress.setVisibility(current.progress < 100 ? View.VISIBLE : View.INVISIBLE);
    }

    private void updateTabCount() {
        tabsBtn.setText(tabs.size() > 99 ? ":)" : String.valueOf(tabs.size()));
    }

    private void go(String text) {
        String url = Web.toUrl(text, store.engine());
        if (url == null || current == null) return;
        hideKeyboard(urlField);
        urlField.clearFocus();
        current.web.loadUrl(url);
    }

    private void hideKeyboard(View v) {
        InputMethodManager imm = (InputMethodManager) getSystemService(Context.INPUT_METHOD_SERVICE);
        if (imm != null) imm.hideSoftInputFromWindow(v.getWindowToken(), 0);
    }

    private void toast(String text) {
        Toast.makeText(this, text, Toast.LENGTH_SHORT).show();
    }

    private AlertDialog.Builder dialog() {
        return new AlertDialog.Builder(this, android.R.style.Theme_Material_Dialog_Alert);
    }

    // =====================================================================================
    // Tabs
    // =====================================================================================

    private Tab newTab(String url, boolean show, Tab parent) {
        Tab t = new Tab();
        t.parent = parent;
        t.url = url;
        t.web = createWebView(t);
        int index = parent != null && tabs.contains(parent) ? tabs.indexOf(parent) + 1 : tabs.size();
        tabs.add(index, t);
        if (url != null) t.web.loadUrl(url);
        if (show) select(t);
        updateTabCount();
        return t;
    }

    private void select(Tab t) {
        if (current != null && current != t) current.web.onPause();
        current = t;
        content.removeAllViews();
        content.addView(t.web, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        t.web.onResume();
        if (t.pendingUrl != null) {
            t.web.loadUrl(t.pendingUrl);
            t.pendingUrl = null;
        }
        closeFind();
        updateBar();
        updateTabCount();
    }

    private void closeTab(Tab t) {
        int index = tabs.indexOf(t);
        if (index < 0) return;
        tabs.remove(index);
        Tab next = null;
        if (t == current) {
            current = null;
            if (t.parent != null && tabs.contains(t.parent)) next = t.parent;
            else if (!tabs.isEmpty()) next = tabs.get(Math.min(index, tabs.size() - 1));
        }
        for (Tab other : tabs) if (other.parent == t) other.parent = null;
        content.removeView(t.web);
        t.web.stopLoading();
        t.web.destroy();
        if (tabs.isEmpty()) newTab(Web.startUrl(store.engine(), null), true, null);
        else if (next != null) select(next);
        updateTabCount();
        if (switcher.getVisibility() == View.VISIBLE) renderSwitcher();
    }

    private WebView createWebView(final Tab tab) {
        final WebView w = new WebView(this);
        w.setBackgroundColor(BG);
        WebSettings s = w.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setDatabaseEnabled(true);
        s.setLoadWithOverviewMode(true);
        s.setUseWideViewPort(true);
        s.setSupportZoom(true);
        s.setBuiltInZoomControls(true);
        s.setDisplayZoomControls(false);
        s.setSupportMultipleWindows(true);
        s.setJavaScriptCanOpenWindowsAutomatically(true); // popups still need a tap: see onCreateWindow
        s.setMixedContentMode(WebSettings.MIXED_CONTENT_COMPATIBILITY_MODE);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(false);
        s.setGeolocationEnabled(false);
        w.setWebViewClient(new Client(tab));
        w.setWebChromeClient(new Chrome(tab));
        w.setDownloadListener(new DownloadListener() {
            @Override
            public void onDownloadStart(String url, String userAgent, String contentDisposition, String mimetype, long length) {
                confirmDownload(url, userAgent, contentDisposition, mimetype, length);
            }
        });
        w.setOnLongClickListener(new View.OnLongClickListener() {
            @Override
            public boolean onLongClick(View v) {
                return onLongPress(tab);
            }
        });
        w.setFindListener(new WebView.FindListener() {
            @Override
            public void onFindResultReceived(int active, int count, boolean done) {
                if (tab == current) findCount.setText(count == 0 ? "0/0" : (active + 1) + "/" + count);
            }
        });
        return w;
    }

    private void setDesktopSite(Tab t, boolean on) {
        t.desktop = on;
        WebSettings s = t.web.getSettings();
        if (on) {
            String ua = defaultUserAgent.replaceAll("\\(Linux; Android[^)]*\\)", "(X11; Linux x86_64)").replace(" Mobile", "");
            s.setUserAgentString(ua);
        } else {
            s.setUserAgentString(null);
        }
        t.web.reload();
    }

    /** Serves the bundled start page under https://halcyon.local/ so it gets a normal, secure origin. */
    private WebResourceResponse serveAsset(String path) {
        if ("/start.html".equals(path) || "/".equals(path)) {
            try {
                InputStream in = getAssets().open("start.html");
                Map<String, String> headers = new HashMap<>();
                headers.put("Cache-Control", "no-store");
                return new WebResourceResponse("text/html", "utf-8", 200, "OK", headers, in);
            } catch (IOException ignored) {
                // fall through to 404
            }
        }
        return new WebResourceResponse("text/plain", "utf-8", 404, "Not Found", null, new ByteArrayInputStream(new byte[0]));
    }

    private final class Client extends WebViewClient {
        private final Tab tab;

        Client(Tab tab) {
            this.tab = tab;
        }

        @Override
        public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
            Uri u = request.getUrl();
            String host = u.getHost();
            if (Web.START_HOST.equals(host)) return serveAsset(u.getPath());
            // Trackers are blocked inside pages; typing or tapping a link to such a site still works.
            if (blockTrackers && !request.isForMainFrame() && web.isBlocked(host)) {
                tab.blocked.incrementAndGet();
                return new WebResourceResponse("text/plain", "utf-8", 403, "Blocked", null, new ByteArrayInputStream(new byte[0]));
            }
            return null;
        }

        @Override
        public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
            return openExternal(view, request.getUrl(), request.hasGesture());
        }

        @Override
        public void onPageStarted(WebView view, String url, Bitmap favicon) {
            tab.url = url;
            tab.icon = favicon;
            tab.blocked.set(0);
            view.setBackgroundColor(Web.isStart(url) ? BG : Color.WHITE);
            if (tab == current) updateBar();
        }

        @Override
        public void onPageFinished(WebView view, String url) {
            tab.url = url;
            if (tab == current) updateBar();
        }

        @Override
        public void doUpdateVisitedHistory(WebView view, String url, boolean isReload) {
            tab.url = url;
            store.visit(view.getTitle(), url);
            if (tab == current) updateBar();
        }
    }

    private final class Chrome extends WebChromeClient {
        private final Tab tab;

        Chrome(Tab tab) {
            this.tab = tab;
        }

        @Override
        public void onProgressChanged(WebView view, int newProgress) {
            tab.progress = newProgress;
            if (tab == current) updateBar();
        }

        @Override
        public void onReceivedTitle(WebView view, String title) {
            tab.title = title;
            store.visit(title, view.getUrl());
        }

        @Override
        public void onReceivedIcon(WebView view, Bitmap icon) {
            tab.icon = icon;
        }

        @Override
        public boolean onCreateWindow(WebView view, boolean isDialog, boolean isUserGesture, Message resultMsg) {
            if (!isUserGesture) return false; // popup blocker: only windows opened by a tap
            Tab t = newTab(null, true, tab);
            WebView.WebViewTransport transport = (WebView.WebViewTransport) resultMsg.obj;
            transport.setWebView(t.web);
            resultMsg.sendToTarget();
            return true;
        }

        @Override
        public void onCloseWindow(WebView window) {
            closeTab(tab);
        }

        @Override
        public void onShowCustomView(View view, CustomViewCallback callback) {
            showCustomView(view, callback);
        }

        @Override
        public void onHideCustomView() {
            hideCustomView();
        }

        @Override
        public boolean onShowFileChooser(WebView webView, ValueCallback<Uri[]> callback, FileChooserParams params) {
            if (fileCallback != null) fileCallback.onReceiveValue(null);
            fileCallback = callback;
            try {
                startActivityForResult(params.createIntent(), REQ_FILE);
                return true;
            } catch (ActivityNotFoundException e) {
                fileCallback = null;
                toast("No app found to pick files");
                return false;
            }
        }

        @Override
        public void onGeolocationPermissionsShowPrompt(String origin, GeolocationPermissions.Callback callback) {
            callback.invoke(origin, false, false);
        }

        @Override
        public void onPermissionRequest(PermissionRequest request) {
            request.deny(); // camera and microphone are not offered to websites
        }
    }

    /** mailto:, tel:, intent:// and app links go to the matching app. Returns true if the WebView should not load it. */
    private boolean openExternal(final WebView view, Uri uri, boolean userTapped) {
        String scheme = uri.getScheme() == null ? "" : uri.getScheme().toLowerCase(Locale.ROOT);
        if (scheme.equals("http") || scheme.equals("https") || scheme.equals("about") || scheme.equals("data")
                || scheme.equals("blob") || scheme.equals("javascript")) {
            return false;
        }
        final Intent intent;
        try {
            intent = scheme.equals("intent") ? Intent.parseUri(uri.toString(), Intent.URI_INTENT_SCHEME) : new Intent(Intent.ACTION_VIEW, uri);
        } catch (URISyntaxException e) {
            return true;
        }
        intent.addCategory(Intent.CATEGORY_BROWSABLE);
        intent.setComponent(null);
        intent.setSelector(null);
        final String fallback = intent.getStringExtra("browser_fallback_url");
        if (userTapped) {
            launchExternal(view, intent, fallback);
        } else {
            dialog().setTitle("Open in another app?")
                    .setMessage(Web.display(view.getUrl()) + " wants to open " + scheme + ":")
                    .setPositiveButton("Open", new DialogInterface.OnClickListener() {
                        @Override
                        public void onClick(DialogInterface d, int which) {
                            launchExternal(view, intent, fallback);
                        }
                    })
                    .setNegativeButton("Stay here", null)
                    .show();
        }
        return true;
    }

    private void launchExternal(WebView view, Intent intent, String fallback) {
        try {
            startActivity(intent);
        } catch (ActivityNotFoundException e) {
            if (fallback != null && (fallback.startsWith("https://") || fallback.startsWith("http://"))) view.loadUrl(fallback);
            else toast("No app found to open this link");
        }
    }

    private void showCustomView(View view, WebChromeClient.CustomViewCallback callback) {
        if (customView != null) {
            callback.onCustomViewHidden();
            return;
        }
        customView = view;
        customCallback = callback;
        fullscreen.addView(view, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        fullscreen.setVisibility(View.VISIBLE);
        getWindow().getDecorView().setSystemUiVisibility(View.SYSTEM_UI_FLAG_FULLSCREEN | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION
                | View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY | View.SYSTEM_UI_FLAG_LAYOUT_STABLE);
    }

    private void hideCustomView() {
        if (customView == null) return;
        fullscreen.removeView(customView);
        fullscreen.setVisibility(View.GONE);
        customView = null;
        getWindow().getDecorView().setSystemUiVisibility(0);
        if (customCallback != null) customCallback.onCustomViewHidden();
        customCallback = null;
    }

    // =====================================================================================
    // Long press on links and images
    // =====================================================================================

    private boolean onLongPress(final Tab tab) {
        WebView.HitTestResult r = tab.web.getHitTestResult();
        final String extra = r.getExtra();
        switch (r.getType()) {
            case WebView.HitTestResult.SRC_ANCHOR_TYPE:
                linkMenu(tab, extra, null);
                return true;
            case WebView.HitTestResult.SRC_IMAGE_ANCHOR_TYPE:
                // the hit test only knows the image; ask the page for the link around it
                Handler h = new Handler(Looper.getMainLooper(), new Handler.Callback() {
                    @Override
                    public boolean handleMessage(Message msg) {
                        String href = msg.getData().getString("url");
                        linkMenu(tab, href != null ? href : extra, extra);
                        return true;
                    }
                });
                tab.web.requestFocusNodeHref(h.obtainMessage());
                return true;
            case WebView.HitTestResult.IMAGE_TYPE:
                linkMenu(tab, null, extra);
                return true;
            default:
                return false;
        }
    }

    private void linkMenu(final Tab tab, final String link, final String image) {
        final List<String> labels = new ArrayList<>();
        final List<Runnable> actions = new ArrayList<>();
        if (link != null && !link.startsWith("javascript:")) {
            labels.add("Open in new tab");
            actions.add(new Runnable() {
                @Override
                public void run() {
                    newTab(link, true, tab);
                }
            });
            labels.add("Open in background");
            actions.add(new Runnable() {
                @Override
                public void run() {
                    newTab(link, false, tab);
                    toast("Opened in a background tab");
                }
            });
            labels.add("Copy link");
            actions.add(new Runnable() {
                @Override
                public void run() {
                    copy(link);
                }
            });
            labels.add("Share link");
            actions.add(new Runnable() {
                @Override
                public void run() {
                    share(link, null);
                }
            });
        }
        if (image != null && (image.startsWith("http://") || image.startsWith("https://"))) {
            labels.add("Open image in new tab");
            actions.add(new Runnable() {
                @Override
                public void run() {
                    newTab(image, true, tab);
                }
            });
            labels.add("Download image");
            actions.add(new Runnable() {
                @Override
                public void run() {
                    confirmDownload(image, tab.web.getSettings().getUserAgentString(), null, null, -1);
                }
            });
        }
        if (labels.isEmpty()) return;
        String title = link != null ? link : image;
        dialog().setTitle(title.length() > 80 ? title.substring(0, 80) + "…" : title)
                .setItems(labels.toArray(new String[0]), new DialogInterface.OnClickListener() {
                    @Override
                    public void onClick(DialogInterface d, int which) {
                        actions.get(which).run();
                    }
                })
                .show();
    }

    private void copy(String text) {
        ClipboardManager cm = (ClipboardManager) getSystemService(Context.CLIPBOARD_SERVICE);
        if (cm != null) {
            cm.setPrimaryClip(ClipData.newPlainText("link", text));
            toast("Link copied");
        }
    }

    private void share(String url, String title) {
        Intent send = new Intent(Intent.ACTION_SEND);
        send.setType("text/plain");
        send.putExtra(Intent.EXTRA_TEXT, url);
        if (title != null) send.putExtra(Intent.EXTRA_SUBJECT, title);
        startActivity(Intent.createChooser(send, "Share"));
    }

    // =====================================================================================
    // Downloads
    // =====================================================================================

    private void confirmDownload(final String url, final String userAgent, String disposition, final String mime, long length) {
        if (!url.startsWith("http://") && !url.startsWith("https://")) {
            toast("This kind of download is not supported");
            return;
        }
        final String name = URLUtil.guessFileName(url, disposition, mime);
        String size = length > 0 ? " (" + Formatter.formatShortFileSize(this, length) + ")" : "";
        dialog().setTitle("Download file?")
                .setMessage(name + size + "\nfrom " + Web.display(url))
                .setPositiveButton("Download", new DialogInterface.OnClickListener() {
                    @Override
                    public void onClick(DialogInterface d, int which) {
                        startDownload(url, userAgent, name, mime);
                    }
                })
                .setNegativeButton("Cancel", null)
                .show();
    }

    private void startDownload(String url, String userAgent, String name, String mime) {
        if (Build.VERSION.SDK_INT < 29 && checkSelfPermission(Manifest.permission.WRITE_EXTERNAL_STORAGE) != PackageManager.PERMISSION_GRANTED) {
            pendingDownload = new String[]{url, userAgent, name, mime};
            requestPermissions(new String[]{Manifest.permission.WRITE_EXTERNAL_STORAGE}, REQ_STORAGE);
            return;
        }
        try {
            DownloadManager.Request r = new DownloadManager.Request(Uri.parse(url));
            if (mime != null) r.setMimeType(mime);
            if (userAgent != null) r.addRequestHeader("User-Agent", userAgent);
            String cookies = CookieManager.getInstance().getCookie(url);
            if (cookies != null) r.addRequestHeader("Cookie", cookies);
            r.setTitle(name);
            r.setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED);
            r.setDestinationInExternalPublicDir(Environment.DIRECTORY_DOWNLOADS, name);
            DownloadManager dm = (DownloadManager) getSystemService(Context.DOWNLOAD_SERVICE);
            dm.enqueue(r);
            toast("Downloading " + name);
        } catch (Exception e) {
            toast("Download failed: " + e.getMessage());
        }
    }

    // =====================================================================================
    // Menus and dialogs
    // =====================================================================================

    private void showMenu() {
        if (current == null) return;
        final boolean start = Web.isStart(current.url);
        PopupMenu pm = new PopupMenu(this, menuBtn);
        Menu m = pm.getMenu();
        if (blockTrackers && !start) {
            int n = current.blocked.get();
            m.add(0, 0, 0, n == 0 ? "No trackers on this page" : n + (n == 1 ? " tracker" : " trackers") + " blocked").setEnabled(false);
        }
        m.add(0, 1, 0, "New tab");
        if (!start) m.add(0, 2, 0, store.isBookmarked(current.url) ? "Remove bookmark" : "Add bookmark");
        m.add(0, 3, 0, "Bookmarks");
        m.add(0, 4, 0, "History");
        m.add(0, 5, 0, "Downloads");
        if (!start) {
            m.add(0, 6, 0, "Share page");
            m.add(0, 7, 0, "Find in page");
            m.add(0, 8, 0, "Desktop site").setCheckable(true).setChecked(current.desktop);
        }
        m.add(0, 9, 0, "Settings");
        pm.setOnMenuItemClickListener(new PopupMenu.OnMenuItemClickListener() {
            @Override
            public boolean onMenuItemClick(MenuItem item) {
                switch (item.getItemId()) {
                    case 1:
                        newTab(Web.startUrl(store.engine(), null), true, null);
                        break;
                    case 2:
                        if (store.isBookmarked(current.url)) {
                            store.removeBookmark(current.url);
                            toast("Bookmark removed");
                        } else {
                            store.addBookmark(TextUtils.isEmpty(current.title) ? Web.display(current.url) : current.title, current.url);
                            toast("Bookmarked");
                        }
                        break;
                    case 3:
                        showList(true);
                        break;
                    case 4:
                        showList(false);
                        break;
                    case 5:
                        try {
                            startActivity(new Intent(DownloadManager.ACTION_VIEW_DOWNLOADS));
                        } catch (ActivityNotFoundException e) {
                            toast("No downloads app found");
                        }
                        break;
                    case 6:
                        share(current.url, current.title);
                        break;
                    case 7:
                        openFind();
                        break;
                    case 8:
                        setDesktopSite(current, !current.desktop);
                        break;
                    case 9:
                        showSettings();
                        break;
                    default:
                        break;
                }
                return true;
            }
        });
        pm.show();
    }

    private void showCalmMenu() {
        PopupMenu pm = new PopupMenu(this, calmBtn);
        final String[] panels = {"breathe", "sounds", "stretch", "focus"};
        String[] labels = {"Breathe", "Focus sounds", "Stretch break", "Focus timer"};
        for (int i = 0; i < labels.length; i++) pm.getMenu().add(0, i, i, labels[i]);
        pm.setOnMenuItemClickListener(new PopupMenu.OnMenuItemClickListener() {
            @Override
            public boolean onMenuItemClick(MenuItem item) {
                openCalm(panels[item.getItemId()]);
                return true;
            }
        });
        pm.show();
    }

    /** Opens one of the start page's calm tools: in this tab if it is the start page, else in a new tab. */
    private void openCalm(String panel) {
        String url = Web.startUrl(store.engine(), panel);
        if (current != null && Web.isStart(current.url)) current.web.loadUrl(url);
        else newTab(url, true, current);
    }

    private void openFind() {
        findBar.setVisibility(View.VISIBLE);
        findField.setText("");
        findCount.setText("");
        findField.requestFocus();
        InputMethodManager imm = (InputMethodManager) getSystemService(Context.INPUT_METHOD_SERVICE);
        if (imm != null) imm.showSoftInput(findField, InputMethodManager.SHOW_IMPLICIT);
    }

    private void closeFind() {
        if (findBar == null || findBar.getVisibility() != View.VISIBLE) return;
        findBar.setVisibility(View.GONE);
        hideKeyboard(findField);
        if (current != null) current.web.clearMatches();
    }

    private void showList(final boolean bookmarks) {
        final List<Store.Entry> items = bookmarks ? store.bookmarks() : store.history();
        AlertDialog.Builder b = dialog().setTitle(bookmarks ? "Bookmarks" : "History").setNegativeButton("Close", null);
        if (items.isEmpty()) {
            b.setMessage(bookmarks ? "No bookmarks yet.\nOpen a page and choose ⋮ → Add bookmark." : "Nothing here yet.").show();
            return;
        }
        final ListView list = new ListView(this);
        list.setDivider(new ColorDrawable(0x22FFFFFF));
        list.setDividerHeight(1);
        final ArrayAdapter<Store.Entry> adapter = new ArrayAdapter<Store.Entry>(this, 0, items) {
            @Override
            public View getView(int position, View convert, ViewGroup parent) {
                Store.Entry e = getItem(position);
                LinearLayout row = new LinearLayout(MainActivity.this);
                row.setOrientation(LinearLayout.VERTICAL);
                row.setPadding(dp(20), dp(10), dp(20), dp(10));
                TextView title = new TextView(MainActivity.this);
                title.setText(TextUtils.isEmpty(e.title) ? Web.display(e.url) : e.title);
                title.setTextColor(TEXT);
                title.setTextSize(15);
                title.setSingleLine(true);
                title.setEllipsize(TextUtils.TruncateAt.END);
                TextView sub = new TextView(MainActivity.this);
                String when = bookmarks ? "" : " · " + DateUtils.getRelativeTimeSpanString(e.time, System.currentTimeMillis(), DateUtils.MINUTE_IN_MILLIS);
                sub.setText(Web.display(e.url) + when);
                sub.setTextColor(MUTED);
                sub.setTextSize(12);
                sub.setSingleLine(true);
                row.addView(title);
                row.addView(sub);
                return row;
            }
        };
        list.setAdapter(adapter);
        if (!bookmarks) {
            b.setNeutralButton("Clear all", new DialogInterface.OnClickListener() {
                @Override
                public void onClick(DialogInterface d, int which) {
                    store.clearHistory();
                    toast("History cleared");
                }
            });
        }
        final AlertDialog d = b.setView(list).show();
        list.setOnItemClickListener(new AdapterView.OnItemClickListener() {
            @Override
            public void onItemClick(AdapterView<?> parent, View view, int position, long id) {
                d.dismiss();
                if (current != null) current.web.loadUrl(items.get(position).url);
            }
        });
        list.setOnItemLongClickListener(new AdapterView.OnItemLongClickListener() {
            @Override
            public boolean onItemLongClick(AdapterView<?> parent, View view, final int position, long id) {
                final Store.Entry e = items.get(position);
                dialog().setItems(new String[]{"Open in new tab", bookmarks ? "Remove bookmark" : "Delete from history"},
                        new DialogInterface.OnClickListener() {
                            @Override
                            public void onClick(DialogInterface dd, int which) {
                                if (which == 0) {
                                    d.dismiss();
                                    newTab(e.url, true, null);
                                } else {
                                    if (bookmarks) store.removeBookmark(e.url);
                                    else store.removeHistory(e);
                                    adapter.notifyDataSetChanged();
                                }
                            }
                        }).show();
                return true;
            }
        });
    }

    private TextView label(String text) {
        TextView t = new TextView(this);
        t.setText(text);
        t.setTextColor(MUTED);
        t.setTextSize(12);
        t.setAllCaps(true);
        t.setPadding(0, dp(14), 0, dp(4));
        return t;
    }

    private void showSettings() {
        LinearLayout box = new LinearLayout(this);
        box.setOrientation(LinearLayout.VERTICAL);
        box.setPadding(dp(24), dp(4), dp(24), dp(8));

        box.addView(label("Search engine"));
        String[] engines = new String[Web.ENGINES.length];
        int engineIndex = 0;
        for (int i = 0; i < engines.length; i++) {
            engines[i] = Web.ENGINES[i][1];
            if (Web.ENGINES[i][0].equals(store.engine())) engineIndex = i;
        }
        final Spinner engineSpin = new Spinner(this);
        engineSpin.setAdapter(new ArrayAdapter<>(this, android.R.layout.simple_spinner_dropdown_item, engines));
        engineSpin.setSelection(engineIndex);
        box.addView(engineSpin);

        box.addView(label("Break reminder"));
        String[] breaks = new String[Store.BREAK_CHOICES.length];
        int breakIndex = 0;
        for (int i = 0; i < breaks.length; i++) {
            int m = Store.BREAK_CHOICES[i];
            breaks[i] = m == 0 ? "Off" : "After " + m + " minutes of browsing";
            if (m == store.breakMinutes()) breakIndex = i;
        }
        final Spinner breakSpin = new Spinner(this);
        breakSpin.setAdapter(new ArrayAdapter<>(this, android.R.layout.simple_spinner_dropdown_item, breaks));
        breakSpin.setSelection(breakIndex);
        box.addView(breakSpin);

        box.addView(label("Privacy"));
        final Switch trackers = new Switch(this);
        trackers.setText("Block trackers & ads (" + web.blocklistSize() + " known domains)");
        trackers.setTextColor(TEXT);
        trackers.setChecked(store.blockTrackers());
        box.addView(trackers);
        final Switch restore = new Switch(this);
        restore.setText("Reopen my tabs when the app starts");
        restore.setTextColor(TEXT);
        restore.setChecked(store.restoreTabs());
        restore.setPadding(0, dp(12), 0, 0);
        box.addView(restore);
        TextView clear = pill("Clear browsing data…", false);
        clear.setOnClickListener(new View.OnClickListener() {
            @Override
            public void onClick(View v) {
                confirmClearData();
            }
        });
        LinearLayout.LayoutParams clp = new LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        clp.topMargin = dp(16);
        box.addView(clear, clp);

        TextView about = new TextView(this);
        about.setText("Halcyon 1.0 – a calm browser built on Android System WebView. Bookmarks, history and settings stay on this phone.");
        about.setTextColor(MUTED);
        about.setTextSize(12);
        about.setPadding(0, dp(18), 0, 0);
        box.addView(about);

        ScrollView scroll = new ScrollView(this);
        scroll.addView(box);
        dialog().setTitle("Settings").setView(scroll)
                .setPositiveButton("Save", new DialogInterface.OnClickListener() {
                    @Override
                    public void onClick(DialogInterface d, int which) {
                        store.setEngine(Web.ENGINES[engineSpin.getSelectedItemPosition()][0]);
                        store.setBreakMinutes(Store.BREAK_CHOICES[breakSpin.getSelectedItemPosition()]);
                        store.setBlockTrackers(trackers.isChecked());
                        store.setRestoreTabs(restore.isChecked());
                        blockTrackers = trackers.isChecked();
                        // start pages show which engine they search with: refresh them
                        for (Tab t : tabs) if (Web.isStart(t.url) && t.pendingUrl == null) t.web.loadUrl(Web.startUrl(store.engine(), null));
                    }
                })
                .setNegativeButton("Cancel", null)
                .show();
    }

    private void confirmClearData() {
        dialog().setTitle("Clear browsing data?")
                .setMessage("Cookies, cache, site data and history will be deleted. You will be signed out of websites, "
                        + "and the start page goes back to its default speed dial. Bookmarks are kept.")
                .setPositiveButton("Clear", new DialogInterface.OnClickListener() {
                    @Override
                    public void onClick(DialogInterface d, int which) {
                        CookieManager.getInstance().removeAllCookies(null);
                        CookieManager.getInstance().flush();
                        WebStorage.getInstance().deleteAllData();
                        for (Tab t : tabs) {
                            t.web.clearCache(true);
                            t.web.clearFormData();
                            t.web.clearHistory();
                        }
                        store.clearHistory();
                        toast("Browsing data cleared");
                    }
                })
                .setNegativeButton("Cancel", null)
                .show();
    }

    // =====================================================================================
    // Break reminder
    // =====================================================================================

    private final Runnable breakTick = new Runnable() {
        @Override
        public void run() {
            long now = SystemClock.elapsedRealtime();
            activeMs += now - lastTick;
            lastTick = now;
            int minutes = store.breakMinutes();
            if (minutes > 0 && activeMs >= minutes * 60_000L && !breakShowing && customView == null) showBreak(minutes);
            handler.postDelayed(this, TICK_MS);
        }
    };

    private void showBreak(final int minutes) {
        breakShowing = true;
        final Runnable snooze = new Runnable() {
            @Override
            public void run() {
                activeMs = Math.max(0, (minutes - 10) * 60_000L);
            }
        };
        dialog().setTitle("Time for a short break")
                .setMessage("You have been browsing for " + minutes + " minutes. One minute of slow breathing or a quick stretch "
                        + "is good for your eyes, your neck and your mind.")
                .setPositiveButton("Breathe", new DialogInterface.OnClickListener() {
                    @Override
                    public void onClick(DialogInterface d, int which) {
                        activeMs = 0;
                        openCalm("breathe");
                    }
                })
                .setNeutralButton("Stretch", new DialogInterface.OnClickListener() {
                    @Override
                    public void onClick(DialogInterface d, int which) {
                        activeMs = 0;
                        openCalm("stretch");
                    }
                })
                .setNegativeButton("In 10 min", new DialogInterface.OnClickListener() {
                    @Override
                    public void onClick(DialogInterface d, int which) {
                        snooze.run();
                    }
                })
                .setOnCancelListener(new DialogInterface.OnCancelListener() {
                    @Override
                    public void onCancel(DialogInterface d) {
                        snooze.run();
                    }
                })
                .setOnDismissListener(new DialogInterface.OnDismissListener() {
                    @Override
                    public void onDismiss(DialogInterface d) {
                        breakShowing = false;
                    }
                })
                .show();
    }
}
