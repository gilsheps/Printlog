package com.threedsheps.printlog;

import android.annotation.SuppressLint;
import android.app.Dialog;
import android.graphics.Color;
import android.net.Uri;
import android.os.Handler;
import android.os.Looper;
import android.os.Message;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.KeyEvent;
import android.view.View;
import android.view.ViewGroup;
import android.view.Window;
import android.webkit.CookieManager;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebStorage;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.TextView;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.util.ArrayList;
import java.util.List;

/**
 * "Sign in through the Bambu website": the Bambu sign-in page in a full-screen window inside the app, so
 * accounts made with Apple / Facebook (and Google, where Google allows it) can sign in without a code by e-mail.
 * When the site sets its `token` cookie the window closes and the token goes back to the app.
 *
 * The window starts and ends with no Bambu cookies (the app's own web view uses none), and the token is
 * never logged. The user agent is the WebView's own: Google may refuse to sign in here, and the app then says so.
 */
@CapacitorPlugin(name = "BambuWeb")
public class BambuWebPlugin extends Plugin {
    private Dialog dialog;
    private WebView main;
    private final List<WebView> popups = new ArrayList<>();
    private PluginCall call;
    private String host;
    private final Handler handler = new Handler(Looper.getMainLooper());
    private final Runnable poll = new Runnable() {
        @Override public void run() { if (dialog != null) { check(null); handler.postDelayed(this, 700); } }
    };

    @PluginMethod
    public void signIn(PluginCall c) {
        String region = c.getString("region", "global");
        host = "china".equals(region) ? "bambulab.cn" : "bambulab.com";
        String url = "china".equals(region) ? "https://bambulab.cn/zh-CN/sign-in" : "https://bambulab.com/en/sign-in";
        if (call != null) { c.reject("busy"); return; }
        call = c;
        getActivity().runOnUiThread(() -> open(url, c.getString("title", "Bambu Lab"), c.getString("close", "Close")));
    }

    private void clearSite() {
        CookieManager cm = CookieManager.getInstance();
        cm.removeAllCookies(null); // the app's own pages keep no cookies; this only empties the sign-in session
        cm.flush();
        WebStorage ws = WebStorage.getInstance();
        for (String o : new String[] { "https://" + host, "https://www." + host }) ws.deleteOrigin(o);
    }

    private int dp(int v) {
        return (int) TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_DIP, v, getContext().getResources().getDisplayMetrics());
    }

    @SuppressLint("SetJavaScriptEnabled")
    private WebView makeWebView() {
        WebView w = new WebView(getActivity());
        WebSettings s = w.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setSupportMultipleWindows(true); // Apple / Facebook open their sign-in in a pop-up that talks back to the page
        s.setJavaScriptCanOpenWindowsAutomatically(true);
        CookieManager.getInstance().setAcceptThirdPartyCookies(w, true);
        w.setWebViewClient(new WebViewClient() {
            @Override public void onPageFinished(WebView v, String u) { check(u); }
            @Override public void doUpdateVisitedHistory(WebView v, String u, boolean reload) { check(u); }
            @Override public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest r) {
                String scheme = r.getUrl().getScheme();
                return !("https".equals(scheme) || "http".equals(scheme)); // no intent:// or app links out of the window
            }
        });
        w.setWebChromeClient(new WebChromeClient() {
            @Override public boolean onCreateWindow(WebView v, boolean dialogWin, boolean userGesture, Message msg) {
                WebView p = makeWebView();
                popups.add(p);
                ((FrameLayout) main.getParent()).addView(p, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
                ((WebView.WebViewTransport) msg.obj).setWebView(p);
                msg.sendToTarget();
                return true;
            }
            @Override public void onCloseWindow(WebView v) { closePopup(v); }
        });
        return w;
    }

    private void closePopup(WebView p) {
        popups.remove(p);
        ViewGroup parent = (ViewGroup) p.getParent();
        if (parent != null) parent.removeView(p);
        p.destroy();
    }

    private void open(String url, String title, String close) {
        clearSite();
        LinearLayout root = new LinearLayout(getActivity());
        root.setOrientation(LinearLayout.VERTICAL);
        root.setBackgroundColor(Color.WHITE);

        LinearLayout bar = new LinearLayout(getActivity());
        bar.setGravity(Gravity.CENTER_VERTICAL);
        bar.setPadding(dp(8), dp(4), dp(8), dp(4));
        TextView x = new TextView(getActivity());
        x.setText("✕");
        x.setTextSize(22);
        x.setTextColor(Color.DKGRAY);
        x.setContentDescription(close);
        x.setGravity(Gravity.CENTER);
        x.setMinWidth(dp(48));
        x.setMinHeight(dp(48));
        x.setOnClickListener(v -> finish(null, null, true));
        TextView t = new TextView(getActivity());
        t.setText(title);
        t.setTextSize(16);
        t.setTextColor(Color.BLACK);
        t.setPadding(dp(8), 0, 0, 0);
        bar.addView(x);
        bar.addView(t, new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1));
        root.addView(bar);

        FrameLayout frame = new FrameLayout(getActivity());
        main = makeWebView();
        frame.addView(main, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        root.addView(frame, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1));

        dialog = new Dialog(getActivity(), android.R.style.Theme_Material_Light_NoActionBar);
        dialog.requestWindowFeature(Window.FEATURE_NO_TITLE);
        dialog.setContentView(root);
        dialog.setCancelable(false);
        dialog.setOnKeyListener((d, code, ev) -> {
            if (code != KeyEvent.KEYCODE_BACK) return false;
            if (ev.getAction() != KeyEvent.ACTION_UP) return true;
            // Back: the pop-up first, then the page's own history, and only then out of the window
            if (!popups.isEmpty()) { WebView p = popups.get(popups.size() - 1); if (p.canGoBack()) p.goBack(); else closePopup(p); }
            else if (main.canGoBack()) main.goBack();
            else finish(null, null, true);
            return true;
        });
        dialog.show();
        main.loadUrl(url);
        handler.postDelayed(poll, 700);
    }

    private static String cookie(String all, String name) {
        if (all == null) return null;
        for (String part : all.split(";")) {
            String p = part.trim();
            if (p.startsWith(name + "=")) return p.substring(name.length() + 1);
        }
        return null;
    }

    private void check(String url) {
        if (dialog == null) return;
        if (url != null) {
            Uri u = Uri.parse(url);
            // Google refuses its sign-in inside an app's web view (it shows "disallowed_useragent")
            if (url.contains("disallowed_useragent") || ("accounts.google.com".equals(u.getHost()) && url.contains("/web-view"))) {
                finish(null, "google-blocked", false);
                return;
            }
        }
        CookieManager cm = CookieManager.getInstance();
        String tok = cookie(cm.getCookie("https://" + host), "token");
        if (tok == null) tok = cookie(cm.getCookie("https://www." + host), "token");
        if (tok != null && tok.length() > 20) finish(tok, null, false);
    }

    private void finish(String token, String error, boolean cancelled) {
        if (dialog == null) return;
        handler.removeCallbacks(poll);
        for (WebView p : new ArrayList<>(popups)) closePopup(p);
        Dialog d = dialog;
        dialog = null;
        main.stopLoading();
        main.destroy();
        main = null;
        d.dismiss();
        clearSite();
        PluginCall c = call;
        call = null;
        if (c == null) return;
        JSObject r = new JSObject();
        if (token != null) r.put("token", token);
        if (error != null) r.put("error", error);
        if (cancelled) r.put("cancelled", true);
        c.resolve(r);
    }
}
