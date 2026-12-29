package com.qingshi.weather;

import android.Manifest;
import android.app.AlertDialog;
import android.content.SharedPreferences;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.text.InputType;
import android.util.Base64;
import android.webkit.JavascriptInterface;
import android.widget.EditText;
import android.widget.LinearLayout;
import java.security.KeyStore;
import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;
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
import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.Collections;

public final class MainActivity extends Activity {
    private static final String APP_HOST = "appassets.androidplatform.net";
    private static final int LOCATION_REQUEST = 42;
    private WebView webView;
    private GeolocationPermissions.Callback pendingLocationCallback;
    private String pendingLocationOrigin;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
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
        webView.setWebViewClient(new WebViewClient() {
            @Override
            public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
                return serve(request);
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

    private static final String KEY_ALIAS = "qweather.local";
    private static final String HOST_PATTERN = "[a-z0-9][a-z0-9-]{0,62}\\.([a-z0-9-]+\\.)*qweatherapi\\.com";

    private SharedPreferences preferences() {
        return getSharedPreferences("qweather", MODE_PRIVATE);
    }

    private SecretKey localKey() throws Exception {
        KeyStore store = KeyStore.getInstance("AndroidKeyStore");
        store.load(null);
        if (store.containsAlias(KEY_ALIAS)) return (SecretKey) store.getKey(KEY_ALIAS, null);
        KeyGenerator generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore");
        generator.init(new KeyGenParameterSpec.Builder(KEY_ALIAS, KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM).setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE).build());
        return generator.generateKey();
    }

    private synchronized void saveAccount(String host, String key) throws Exception {
        Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
        cipher.init(Cipher.ENCRYPT_MODE, localKey());
        cipher.updateAAD(host.getBytes(StandardCharsets.UTF_8));
        byte[] data = cipher.doFinal(key.getBytes(StandardCharsets.UTF_8));
        preferences().edit().putString("host", host).putString("iv", Base64.encodeToString(cipher.getIV(), Base64.NO_WRAP))
                .putString("data", Base64.encodeToString(data, Base64.NO_WRAP)).apply();
    }

    private synchronized String[] readAccount() throws Exception {
        SharedPreferences prefs = preferences();
        String host = prefs.getString("host", "");
        if (!host.matches(HOST_PATTERN)) throw new IllegalStateException();
        Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
        cipher.init(Cipher.DECRYPT_MODE, localKey(), new GCMParameterSpec(128, Base64.decode(prefs.getString("iv", ""), Base64.NO_WRAP)));
        cipher.updateAAD(host.getBytes(StandardCharsets.UTF_8));
        byte[] data = cipher.doFinal(Base64.decode(prefs.getString("data", ""), Base64.NO_WRAP));
        return new String[]{host, new String(data, StandardCharsets.UTF_8)};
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
            if (h.length() > 253 || !h.matches(HOST_PATTERN)) { host.setError("请填写控制台中的专属域名，末尾为 .qweatherapi.com"); return; }
            if (!k.matches("[!-~]{1,512}")) { key.setError("请粘贴完整的 API Key"); return; }
            try {
                saveAccount(h, k);
                key.setText("");
                dialog.dismiss();
                accountChanged();
            } catch (Exception e) { key.setError("本机加密保存失败，请重试"); }
        });
    }

    private WebResourceResponse serve(WebResourceRequest request) {
        Uri uri = request.getUrl();
        if (!"https".equals(uri.getScheme()) || !APP_HOST.equals(uri.getHost()) || !"GET".equals(request.getMethod())) {
            return response(403, "Forbidden", "text/plain", "Unsupported request");
        }
        try {
            String path = uri.getPath();
            if (path != null && path.startsWith("/assets/")) {
                String name = path.substring(8);
                if (!(name.equals("index.html") || name.equals("app.js") || name.equals("providers.js") || name.equals("china-cities.js") || name.equals("style.css"))) {
                    return response(404, "Not Found", "text/plain", "Asset not found");
                }
                String mime = name.endsWith(".html") ? "text/html" : name.endsWith(".css") ? "text/css" : "application/javascript";
                return new WebResourceResponse(mime, "UTF-8", 200, "OK", Collections.singletonMap("Cache-Control", "no-cache"), getAssets().open(name));
            }
            String endpoint;
            String[] account = null;
            if ("/api/open-meteo".equals(path)) endpoint = "https://api.open-meteo.com/v1/forecast";
            else if ("/api/geocoding".equals(path)) endpoint = "https://geocoding-api.open-meteo.com/v1/search";
            else if ("/api/wttr".equals(path)) {
                String coords = uri.getQueryParameter("coords");
                if (coords == null || !coords.matches("-?[0-9]{1,3}([.][0-9]+)?,-?[0-9]{1,3}([.][0-9]+)?")) return response(400, "Bad Request", "text/plain", "Invalid coordinates");
                endpoint = "https://wttr.in/" + coords;
            } else if (path != null && path.matches("/api/qweather/(current|hourly|daily|warning)")) {
                String lat = uri.getQueryParameter("lat"), lon = uri.getQueryParameter("lon");
                String coordinate = "-?[0-9]{1,3}[.][0-9]{2}";
                if (lat == null || lon == null || !lat.matches(coordinate) || !lon.matches(coordinate)
                        || Math.abs(Double.parseDouble(lat)) > 90 || Math.abs(Double.parseDouble(lon)) > 180) {
                    return response(400, "Bad Request", "text/plain", "Invalid coordinates");
                }
                try { account = readAccount(); }
                catch (Exception e) { return response(401, "Unauthorized", "text/plain", "Please configure QWeather"); }
                String kind = uri.getLastPathSegment();
                if ("warning".equals(kind)) endpoint = "https://" + account[0] + "/weatheralert/v1/current/" + lat + "/" + lon + "?lang=zh&localTime=true";
                else {
                    endpoint = "https://" + account[0] + "/weather/v1/" + kind + "/" + lat + "/" + lon + "?lang=zh";
                    if ("hourly".equals(kind)) endpoint += "&hours=24";
                    if ("daily".equals(kind)) endpoint += "&days=7";
                }
            } else if ("/api/china-weather".equals(path)) {
                String city = uri.getQueryParameter("city");
                if (city == null || !city.matches("[0-9]{9}")) return response(400, "Bad Request", "text/plain", "Invalid city");
                endpoint = "https://www.weather.com.cn/weather/" + city + ".shtml";
            } else return response(404, "Not Found", "text/plain", "Route not found");
            Uri.Builder upstream = Uri.parse(endpoint).buildUpon();
            if (account == null) for (String name : uri.getQueryParameterNames()) {
                if (!name.equals("coords") && !name.equals("city")) upstream.appendQueryParameter(name, uri.getQueryParameter(name));
            }
            HttpURLConnection connection = (HttpURLConnection) new URL(upstream.build().toString()).openConnection();
            connection.setConnectTimeout(8000);
            connection.setReadTimeout(8000);
            connection.setInstanceFollowRedirects(false);
            connection.setRequestProperty("Accept", "/api/china-weather".equals(path) ? "text/html" : "application/json,text/plain");
            connection.setRequestProperty("User-Agent", "Qingyubiao/1.4 (Android)");
            if (account != null) {
                connection.setUseCaches(false);
                connection.setRequestProperty("X-QW-Api-Key", account[1]);
                connection.setRequestProperty("Accept-Encoding", "gzip");
            }
            try {
                int status = connection.getResponseCode();
                if (status != 200) {
                    InputStream errorStream = connection.getErrorStream();
                    ByteArrayOutputStream errorBody = new ByteArrayOutputStream();
                    if (errorStream != null) try (InputStream stream = errorStream;
                                                   InputStream input = "gzip".equalsIgnoreCase(connection.getContentEncoding())
                                                           ? new java.util.zip.GZIPInputStream(stream) : stream) {
                        byte[] buffer = new byte[4096];
                        int length;
                        while ((length = input.read(buffer)) != -1 && errorBody.size() < 32768) errorBody.write(buffer, 0, length);
                    }
                    String body = errorBody.size() == 0 ? "{\"error\":\"Weather service unavailable\",\"httpStatus\":" + status + "}" : new String(errorBody.toByteArray(), StandardCharsets.UTF_8);
                    return response(status >= 400 && status <= 599 ? status : 502, "Upstream Error", "application/json", body);
                }
                ByteArrayOutputStream output = new ByteArrayOutputStream();
                try (InputStream stream = connection.getInputStream();
                     InputStream input = "gzip".equalsIgnoreCase(connection.getContentEncoding()) ? new java.util.zip.GZIPInputStream(stream) : stream) {
                    byte[] buffer = new byte[8192];
                    int length;
                    while ((length = input.read(buffer)) != -1) {
                        if (output.size() + length > 2 * 1024 * 1024) throw new java.io.IOException("Response too large");
                        output.write(buffer, 0, length);
                    }
                }
                String mime = "/api/china-weather".equals(path) ? "text/plain" : "application/json";
                return new WebResourceResponse(mime, "UTF-8", 200, "OK", Collections.singletonMap("Cache-Control", "no-store"), new ByteArrayInputStream(output.toByteArray()));
            } finally { connection.disconnect(); }
        } catch (Exception error) {
            return response(502, "Bad Gateway", "application/json", "{\"error\":\"Network request failed\"}");
        }
    }

    private WebResourceResponse response(int status, String reason, String mime, String body) {
        return new WebResourceResponse(mime, "UTF-8", status, reason, Collections.singletonMap("Cache-Control", "no-store"), new ByteArrayInputStream(body.getBytes(StandardCharsets.UTF_8)));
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
        if (pendingLocationCallback != null) {
            pendingLocationCallback.invoke(pendingLocationOrigin, false, false);
            pendingLocationCallback = null;
            pendingLocationOrigin = null;
        }
        if (webView != null) { webView.stopLoading(); webView.destroy(); webView = null; }
        super.onDestroy();
    }
}
