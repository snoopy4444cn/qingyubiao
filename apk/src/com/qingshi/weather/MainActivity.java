package com.qingshi.weather;

import android.Manifest;
import android.app.AlertDialog;
import android.content.SharedPreferences;
import android.text.InputType;
import android.webkit.JavascriptInterface;
import android.widget.EditText;
import android.widget.LinearLayout;
import android.app.Activity;
import android.content.pm.PackageManager;
import android.graphics.Color;
import android.net.Uri;
import android.os.Bundle;
import android.webkit.GeolocationPermissions;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;

public final class MainActivity extends Activity {
    private static final String APP_HOST = "appassets.androidplatform.net";
    private static final int LOCATION_REQUEST = 42;
    private WebView webView;
    private boolean iconActivityStarted;
    private GeolocationPermissions.Callback pendingLocationCallback;
    private String pendingLocationOrigin;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        MainWeatherIcon.activityStarted();
        iconActivityStarted = true;
        webView = new WebView(this);
        webView.setBackgroundColor(Color.rgb(244, 248, 248));
        WebSettings settings = webView.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(false);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        settings.setGeolocationEnabled(true);
        settings.setBuiltInZoomControls(false);
        settings.setDisplayZoomControls(false);
        webView.addJavascriptInterface(new QWeatherSettings(), "QWeatherSettings");
        webView.addJavascriptInterface(new MainWeatherIcon(this), "MainWeatherIcon");
        MainWeatherIcon.initialize(this);
        webView.setWebViewClient(new WebViewClient() {
            @Override
            public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
                return WeatherRequests.serve(MainActivity.this, request);
            }
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                Uri uri = request.getUrl();
                return !"https".equals(uri.getScheme()) || !APP_HOST.equals(uri.getHost());
            }
        });
        webView.setWebChromeClient(new WebChromeClient() {
            @Override
            public void onGeolocationPermissionsShowPrompt(String origin, GeolocationPermissions.Callback callback) {
                if (!origin.equals("https://" + APP_HOST + "/") && !origin.equals("https://" + APP_HOST)) {
                    callback.invoke(origin, false, false);
                    return;
                }
                if (checkSelfPermission(Manifest.permission.ACCESS_FINE_LOCATION) != PackageManager.PERMISSION_GRANTED
                        && checkSelfPermission(Manifest.permission.ACCESS_COARSE_LOCATION) != PackageManager.PERMISSION_GRANTED) {
                    if (pendingLocationCallback != null) pendingLocationCallback.invoke(pendingLocationOrigin, false, false);
                    pendingLocationOrigin = origin;
                    pendingLocationCallback = callback;
                    requestPermissions(new String[]{Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION}, LOCATION_REQUEST);
                    return;
                }
                callback.invoke(origin, true, false);
            }
        });
        setContentView(webView);
        webView.loadUrl("https://" + APP_HOST + "/assets/index.html");
    }

    @Override
    protected void onStart() {
        super.onStart();
        if (!iconActivityStarted) {
            MainWeatherIcon.activityStarted();
            iconActivityStarted = true;
        }
    }

    @Override
    protected void onStop() {
        if (iconActivityStarted) {
            iconActivityStarted = false;
            MainWeatherIcon.activityStopped(this);
        }
        super.onStop();
    }

    private SharedPreferences preferences() {
        return getSharedPreferences("qweather", MODE_PRIVATE);
    }

    // Only the local application page can open the native dialog. JS never receives the key.
    public final class QWeatherSettings {
        @JavascriptInterface public boolean configured() { return preferences().contains("data"); }
        @JavascriptInterface public void configure() {
            runOnUiThread(() -> {
                String page = webView == null ? null : webView.getUrl();
                if (page != null && ("https://" + APP_HOST + "/assets/index.html").equals(page.split("#", 2)[0])) showAccountDialog();
            });
        }
    }

    private void accountChanged() {
        webView.evaluateJavascript("window.dispatchEvent(new Event('qweatherchange'))", null);
    }

    private void showAccountDialog() {
        LinearLayout fields = new LinearLayout(this);
        fields.setOrientation(LinearLayout.VERTICAL);
        int inset = (int)(20 * getResources().getDisplayMetrics().density);
        fields.setPadding(inset, inset / 2, inset, 0);
        EditText host = new EditText(this);
        host.setHint("API Host");
        host.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_URI);
        host.setSingleLine();
        host.setText(preferences().getString("host", ""));
        EditText key = new EditText(this);
        key.setHint("API Key");
        key.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_PASSWORD);
        key.setSingleLine();
        key.setSaveEnabled(false);
        android.widget.Button console = new android.widget.Button(this);
        console.setText("注册或打开和风天气控制台");
        console.setOnClickListener(v -> {
            try {
                startActivity(new android.content.Intent(android.content.Intent.ACTION_VIEW, Uri.parse("https://console.qweather.com/")));
            } catch (android.content.ActivityNotFoundException e) {
                android.widget.Toast.makeText(this, "请用浏览器访问 console.qweather.com", android.widget.Toast.LENGTH_LONG).show();
            }
        });
        fields.addView(console);
        fields.addView(host);
        fields.addView(key);
        AlertDialog.Builder builder = new AlertDialog.Builder(this).setTitle("和风天气设置")
                .setMessage("在控制台「设置」复制 API Host，在「项目管理」创建 API Key。密钥在本机加密保存。每次刷新会请求实况、小时和逐日预报，计入账号用量。")
                .setView(fields).setPositiveButton("保存并使用", null).setNegativeButton("取消", null);
        if (preferences().contains("data")) builder.setNeutralButton("移除", (dialog, which) -> {
            new AlertDialog.Builder(this).setMessage("移除本机保存的和风天气凭据？").setNegativeButton("取消", null)
                    .setPositiveButton("移除", (d, w) -> { preferences().edit().clear().apply(); accountChanged(); }).show();
        });
        AlertDialog dialog = builder.create();
        dialog.getWindow().addFlags(android.view.WindowManager.LayoutParams.FLAG_SECURE);
        dialog.show();
        dialog.getButton(AlertDialog.BUTTON_POSITIVE).setOnClickListener(view -> {
            String h = host.getText().toString().trim().toLowerCase(java.util.Locale.ROOT).replaceFirst("^https://", "").replaceFirst("/$", "");
            String k = key.getText().toString().trim();
            if (h.length() > 253 || !h.matches(WeatherRequests.HOST_PATTERN)) { host.setError("请填写控制台中的专属域名，末尾为 .qweatherapi.com"); return; }
            if (!k.matches("[!-~]{1,512}")) { key.setError("请粘贴完整的 API Key"); return; }
            try {
                WeatherRequests.saveAccount(this, h, k);
                key.setText("");
                dialog.dismiss();
                accountChanged();
            } catch (Exception e) { key.setError("本机加密保存失败，请重试"); }
        });
    }

    @Override
    public void onRequestPermissionsResult(int requestCode, String[] permissions, int[] grantResults) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults);
        if (requestCode != LOCATION_REQUEST || pendingLocationCallback == null) return;
        boolean granted = false;
        for (int result : grantResults) if (result == PackageManager.PERMISSION_GRANTED) { granted = true; break; }
        GeolocationPermissions.Callback callback = pendingLocationCallback;
        String origin = pendingLocationOrigin;
        pendingLocationCallback = null;
        pendingLocationOrigin = null;
        callback.invoke(origin, granted, false);
    }
    @Override
    public void onBackPressed() {
        if (webView != null && webView.canGoBack()) webView.goBack();
        else super.onBackPressed();
    }
    @Override
    protected void onDestroy() {
        if (iconActivityStarted) {
            iconActivityStarted = false;
            MainWeatherIcon.activityStopped(this);
        }
        if (pendingLocationCallback != null) {
            pendingLocationCallback.invoke(pendingLocationOrigin, false, false);
            pendingLocationCallback = null;
            pendingLocationOrigin = null;
        }
        if (webView != null) { webView.stopLoading(); webView.destroy(); webView = null; }
        super.onDestroy();
    }
}
