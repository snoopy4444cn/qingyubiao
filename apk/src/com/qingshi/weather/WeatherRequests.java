package com.qingshi.weather;

import android.content.Context;
import android.content.SharedPreferences;
import android.net.Uri;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.Base64;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.security.KeyStore;
import java.util.Collections;
import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;

final class WeatherRequests {
    static final String APP_HOST = "appassets.androidplatform.net";
    static final String HOST_PATTERN = "[a-z0-9][a-z0-9-]{0,62}\\.([a-z0-9-]+\\.)*qweatherapi\\.com";
    private static final String KEY_ALIAS = "qweather.local";

    private WeatherRequests() {
    }

    private static SecretKey localKey() throws Exception {
        KeyStore store = KeyStore.getInstance("AndroidKeyStore");
        store.load(null);
        if (store.containsAlias(KEY_ALIAS)) return (SecretKey) store.getKey(KEY_ALIAS, null);
        KeyGenerator generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore");
        generator.init(new KeyGenParameterSpec.Builder(KEY_ALIAS, KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM).setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE).build());
        return generator.generateKey();
    }

    static synchronized void saveAccount(Context context, String host, String key) throws Exception {
        Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
        cipher.init(Cipher.ENCRYPT_MODE, localKey());
        cipher.updateAAD(host.getBytes(StandardCharsets.UTF_8));
        byte[] data = cipher.doFinal(key.getBytes(StandardCharsets.UTF_8));
        context.getSharedPreferences("qweather", Context.MODE_PRIVATE).edit().putString("host", host)
                .putString("iv", Base64.encodeToString(cipher.getIV(), Base64.NO_WRAP))
                .putString("data", Base64.encodeToString(data, Base64.NO_WRAP)).apply();
    }

    private static synchronized String[] readAccount(Context context) throws Exception {
        SharedPreferences preferences = context.getSharedPreferences("qweather", Context.MODE_PRIVATE);
        String host = preferences.getString("host", "");
        if (!host.matches(HOST_PATTERN)) throw new IllegalStateException();
        Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
        cipher.init(Cipher.DECRYPT_MODE, localKey(), new GCMParameterSpec(128,
                Base64.decode(preferences.getString("iv", ""), Base64.NO_WRAP)));
        cipher.updateAAD(host.getBytes(StandardCharsets.UTF_8));
        byte[] data = cipher.doFinal(Base64.decode(preferences.getString("data", ""), Base64.NO_WRAP));
        return new String[]{host, new String(data, StandardCharsets.UTF_8)};
    }

    static WebResourceResponse serve(Context context, WebResourceRequest request) {
        Uri uri = request.getUrl();
        if (!"https".equals(uri.getScheme()) || !APP_HOST.equals(uri.getHost()) || !"GET".equals(request.getMethod())) {
            return response(403, "Forbidden", "text/plain", "Unsupported request");
        }
        try {
            String path = uri.getPath();
            if (path != null && path.startsWith("/assets/")) {
                String name = path.substring(8);
                if (!(name.equals("index.html") || name.equals("app.js") || name.equals("providers.js")
                        || name.equals("china-cities.js") || name.equals("style.css")
                        || name.equals("background-weather.js"))) {
                    return response(404, "Not Found", "text/plain", "Asset not found");
                }
                String mime = name.endsWith(".html") ? "text/html" : name.endsWith(".css") ? "text/css" : "application/javascript";
                return new WebResourceResponse(mime, "UTF-8", 200, "OK",
                        Collections.singletonMap("Cache-Control", "no-cache"), context.getAssets().open(name));
            }
            String endpoint;
            String[] account = null;
            if ("/api/open-meteo".equals(path)) endpoint = "https://api.open-meteo.com/v1/forecast";
            else if ("/api/geocoding".equals(path)) endpoint = "https://geocoding-api.open-meteo.com/v1/search";
            else if ("/api/wttr".equals(path)) {
                String coords = uri.getQueryParameter("coords");
                if (coords == null || !coords.matches("-?[0-9]{1,3}([.][0-9]+)?,-?[0-9]{1,3}([.][0-9]+)?")) {
                    return response(400, "Bad Request", "text/plain", "Invalid coordinates");
                }
                endpoint = "https://wttr.in/" + coords;
            } else if (path != null && path.matches("/api/qweather/(current|hourly|daily|warning)")) {
                String latitude = uri.getQueryParameter("lat"), longitude = uri.getQueryParameter("lon");
                String coordinate = "-?[0-9]{1,3}[.][0-9]{2}";
                if (latitude == null || longitude == null || !latitude.matches(coordinate) || !longitude.matches(coordinate)
                        || Math.abs(Double.parseDouble(latitude)) > 90 || Math.abs(Double.parseDouble(longitude)) > 180) {
                    return response(400, "Bad Request", "text/plain", "Invalid coordinates");
                }
                try { account = readAccount(context); }
                catch (Exception error) { return response(401, "Unauthorized", "text/plain", "Please configure QWeather"); }
                String kind = uri.getLastPathSegment();
                if ("warning".equals(kind)) {
                    endpoint = "https://" + account[0] + "/weatheralert/v1/current/" + latitude + "/" + longitude + "?lang=zh&localTime=true";
                } else {
                    endpoint = "https://" + account[0] + "/weather/v1/" + kind + "/" + latitude + "/" + longitude + "?lang=zh";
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
            connection.setUseCaches(false);
            connection.setInstanceFollowRedirects(false);
            connection.setRequestProperty("Accept", "/api/china-weather".equals(path) ? "text/html" : "application/json,text/plain");
            connection.setRequestProperty("User-Agent", "Qingyubiao/1.6 (Android)");
            if (account != null) {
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
                    String body = errorBody.size() == 0 ? "{\"error\":\"Weather service unavailable\",\"httpStatus\":" + status + "}"
                            : new String(errorBody.toByteArray(), StandardCharsets.UTF_8);
                    return response(status >= 400 && status <= 599 ? status : 502, "Upstream Error", "application/json", body);
                }
                ByteArrayOutputStream output = new ByteArrayOutputStream();
                try (InputStream stream = connection.getInputStream();
                        InputStream input = "gzip".equalsIgnoreCase(connection.getContentEncoding())
                                ? new java.util.zip.GZIPInputStream(stream) : stream) {
                    byte[] buffer = new byte[8192];
                    int length;
                    while ((length = input.read(buffer)) != -1) {
                        if (output.size() + length > 2 * 1024 * 1024) throw new java.io.IOException("Response too large");
                        output.write(buffer, 0, length);
                    }
                }
                String mime = "/api/china-weather".equals(path) ? "text/plain" : "application/json";
                return new WebResourceResponse(mime, "UTF-8", 200, "OK", Collections.singletonMap("Cache-Control", "no-store"),
                        new ByteArrayInputStream(output.toByteArray()));
            } finally { connection.disconnect(); }
        } catch (Exception error) {
            return response(502, "Bad Gateway", "application/json", "{\"error\":\"Network request failed\"}");
        }
    }

    private static WebResourceResponse response(int status, String reason, String mime, String body) {
        return new WebResourceResponse(mime, "UTF-8", status, reason, Collections.singletonMap("Cache-Control", "no-store"),
                new ByteArrayInputStream(body.getBytes(StandardCharsets.UTF_8)));
    }
}
