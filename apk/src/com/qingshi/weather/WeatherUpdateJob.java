package com.qingshi.weather;

import android.app.job.JobInfo;
import android.app.job.JobParameters;
import android.app.job.JobScheduler;
import android.app.job.JobService;
import android.content.ComponentName;
import android.content.Context;
import android.net.Uri;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.os.PersistableBundle;
import android.util.Log;
import android.webkit.JavascriptInterface;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import java.io.ByteArrayInputStream;
import java.nio.charset.StandardCharsets;
import java.util.Collections;
import org.json.JSONException;
import org.json.JSONObject;

public final class WeatherUpdateJob extends JobService {
    private static final int JOB_ID = 7801;
    private static final int EXPIRY_JOB_ID = 7802;
    private static final long INTERVAL_MILLIS = 30 * 60 * 1000;
    private static final long FLEX_MILLIS = 10 * 60 * 1000;
    private static final long RUN_TIMEOUT_MILLIS = 120 * 1000;
    private static final String ORIGIN = "https://appassets.androidplatform.net";
    private static final String PAGE = ORIGIN + "/assets/background.html";
    private static final String HTML = "<!doctype html><html><head><meta charset=\"UTF-8\">"
            + "<meta http-equiv=\"Content-Security-Policy\" content=\"default-src 'none'; "
            + "script-src 'self'; connect-src 'self'; frame-src 'none'; base-uri 'none'\">"
            + "<script src=\"/assets/china-cities.js\"></script>"
            + "<script src=\"/assets/providers.js\"></script>"
            + "<script src=\"/assets/background-weather.js\"></script></head><body></body></html>";
    private final Handler mainHandler = new Handler(Looper.getMainLooper());
    private volatile Run currentRun;

    public static void ensureScheduled(Context context) {
        if (WeatherIconState.readConfig(context) == null) return;
        try {
            JobScheduler scheduler = (JobScheduler) context.getSystemService(Context.JOB_SCHEDULER_SERVICE);
            if (scheduler == null) return;
            ComponentName service = new ComponentName(context, WeatherUpdateJob.class);
            boolean periodicScheduled = false;
            for (JobInfo pending : scheduler.getAllPendingJobs()) {
                if (pending.getId() == JOB_ID && service.equals(pending.getService()) && pending.isPeriodic()
                        && pending.getIntervalMillis() == INTERVAL_MILLIS && pending.isPersisted()
                        && pending.getNetworkType() == JobInfo.NETWORK_TYPE_ANY
                        && (Build.VERSION.SDK_INT < 24 || pending.getFlexMillis() == FLEX_MILLIS)) {
                    periodicScheduled = true;
                    break;
                }
            }
            if (!periodicScheduled) {
                JobInfo.Builder builder = new JobInfo.Builder(JOB_ID, service)
                        .setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY).setPersisted(true)
                        .setBackoffCriteria(5 * 60 * 1000, JobInfo.BACKOFF_POLICY_EXPONENTIAL);
                if (Build.VERSION.SDK_INT >= 24) builder.setPeriodic(INTERVAL_MILLIS, FLEX_MILLIS);
                else builder.setPeriodic(INTERVAL_MILLIS);
                scheduler.schedule(builder.build());
            }
            ensureExpiryScheduled(context, scheduler);
        } catch (RuntimeException error) {
            Log.w("WeatherIcon", "Unable to schedule weather updates", error);
        }
    }

    private static void ensureExpiryScheduled(Context context, JobScheduler scheduler) {
        WeatherIconState.Observation observation = WeatherIconState.readObservation(context);
        long now = System.currentTimeMillis();
        long expiresAt = observation == null ? 0 : (observation.observedAt + 7201) * 1000;
        if (observation == null || observation.forecastOnly || expiresAt <= now
                || observation.observedAt * 1000 > now + 600000) {
            scheduler.cancel(EXPIRY_JOB_ID);
            return;
        }
        ComponentName service = new ComponentName(context, WeatherUpdateJob.class);
        for (JobInfo pending : scheduler.getAllPendingJobs()) {
            if (pending.getId() == EXPIRY_JOB_ID && service.equals(pending.getService())
                    && pending.getExtras().getLong("expiresAt", 0) == expiresAt) return;
        }
        PersistableBundle extras = new PersistableBundle();
        extras.putLong("expiresAt", expiresAt);
        long delay = expiresAt - now;
        scheduler.schedule(new JobInfo.Builder(EXPIRY_JOB_ID, service).setPersisted(true).setExtras(extras)
                .setMinimumLatency(delay).setOverrideDeadline(delay + 5 * 60 * 1000).build());
    }

    @Override
    public boolean onStartJob(JobParameters parameters) {
        if (parameters.getJobId() == EXPIRY_JOB_ID) {
            try {
                MainWeatherIcon.expireIfNeeded(this);
                JobScheduler scheduler = (JobScheduler) getSystemService(Context.JOB_SCHEDULER_SERVICE);
                if (scheduler != null) ensureExpiryScheduled(this, scheduler);
            } catch (RuntimeException error) {
                Log.w("WeatherIcon", "Unable to expire weather icon", error);
            }
            return false;
        }
        WeatherIconState.Config config = WeatherIconState.readConfig(this);
        if (config == null) return false;
        if (currentRun != null) currentRun.cancel();
        Run run = new Run(parameters, config);
        currentRun = run;
        run.timeout = () -> finish(run, null, true);
        mainHandler.postDelayed(run.timeout, RUN_TIMEOUT_MILLIS);
        try {
            MainWeatherIcon.expireIfNeeded(this);
            run.webView = new WebView(getApplicationContext());
            WebSettings settings = run.webView.getSettings();
            settings.setJavaScriptEnabled(true);
            settings.setDomStorageEnabled(false);
            settings.setAllowFileAccess(false);
            settings.setAllowContentAccess(false);
            settings.setGeolocationEnabled(false);
            settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
            run.webView.addJavascriptInterface(new BackgroundBridge(run), "BackgroundWeather");
            run.webView.setWebViewClient(new WebViewClient() {
                @Override
                public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
                    if (!active(run) || !allowedRequest(request)) return blocked();
                    WebResourceResponse response = WeatherRequests.serve(getApplicationContext(), request);
                    if (active(run)) return response;
                    try {
                        if (response.getData() != null) response.getData().close();
                    } catch (java.io.IOException error) {
                    }
                    return blocked();
                }

                @Override
                public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                    return true;
                }

                @Override
                public boolean shouldOverrideUrlLoading(WebView view, String url) {
                    return true;
                }

                @Override
                public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
                    if (request.isForMainFrame()) finish(run, null, true);
                }
            });
            run.webView.loadDataWithBaseURL(PAGE, HTML, "text/html", "UTF-8", null);
        } catch (RuntimeException error) {
            Log.w("WeatherIcon", "Unable to start background weather", error);
            mainHandler.post(() -> finish(run, null, true));
        }
        return true;
    }

    @Override
    public boolean onStopJob(JobParameters parameters) {
        Run run = currentRun;
        if (run != null && run.parameters.getJobId() == parameters.getJobId()) {
            currentRun = null;
            run.cancel();
        }
        return parameters.getJobId() != EXPIRY_JOB_ID;
    }

    @Override
    public void onDestroy() {
        if (currentRun != null) currentRun.cancel();
        currentRun = null;
        super.onDestroy();
    }

    private boolean active(Run run) {
        return currentRun == run && !run.cancelled;
    }

    private void finish(Run run, String payload, boolean retry) {
        if (!active(run)) return;
        try {
            if (payload != null) MainWeatherIcon.applyBackground(this, run.config.signature, payload);
        } catch (JSONException | RuntimeException error) {
            retry = true;
            Log.w("WeatherIcon", "Unable to store background weather", error);
        }
        try {
            MainWeatherIcon.expireIfNeeded(this);
            ensureScheduled(this);
        } catch (RuntimeException error) {
            Log.w("WeatherIcon", "Unable to finalize background weather", error);
        }
        currentRun = null;
        run.cancel();
        jobFinished(run.parameters, retry);
    }

    private static boolean allowedRequest(WebResourceRequest request) {
        Uri uri = request.getUrl();
        if (!"https".equals(uri.getScheme()) || !WeatherRequests.APP_HOST.equals(uri.getHost())
                || !"GET".equals(request.getMethod())) return false;
        String path = uri.getPath();
        return "/assets/china-cities.js".equals(path) || "/assets/providers.js".equals(path)
                || "/assets/background-weather.js".equals(path) || "/api/open-meteo".equals(path)
                || "/api/wttr".equals(path) || "/api/china-weather".equals(path)
                || (path != null && path.matches("/api/qweather/(current|hourly|daily)"));
    }

    private static WebResourceResponse blocked() {
        return new WebResourceResponse("text/plain", "UTF-8", 403, "Forbidden",
                Collections.singletonMap("Cache-Control", "no-store"),
                new ByteArrayInputStream("Unsupported background request".getBytes(StandardCharsets.UTF_8)));
    }

    public final class BackgroundBridge {
        private final Run run;

        BackgroundBridge(Run run) {
            this.run = run;
        }

        @JavascriptInterface
        public String configuration() {
            return active(run) ? run.configuration : "{}";
        }

        @JavascriptInterface
        public void complete(String payload) {
            if (payload == null || payload.length() > 8192) {
                failed();
                return;
            }
            mainHandler.post(() -> finish(run, payload, false));
        }

        @JavascriptInterface
        public void failed() {
            mainHandler.post(() -> finish(run, null, true));
        }
    }

    private final class Run {
        final JobParameters parameters;
        final WeatherIconState.Config config;
        final String configuration;
        volatile boolean cancelled;
        WebView webView;
        Runnable timeout;

        Run(JobParameters parameters, WeatherIconState.Config config) {
            this.parameters = parameters;
            this.config = config;
            try {
                JSONObject location = new JSONObject().put("name", config.city).put("country", config.country)
                        .put("admin1", config.admin1).put("chinaCityId", config.chinaCityId)
                        .put("latitude", config.latitude).put("longitude", config.longitude)
                        .put("timezone", config.timezone);
                configuration = new JSONObject().put("source", config.source).put("location", location).toString();
            } catch (JSONException error) {
                throw new IllegalArgumentException(error);
            }
        }

        void cancel() {
            cancelled = true;
            if (timeout != null) mainHandler.removeCallbacks(timeout);
            if (webView == null) return;
            WebView pending = webView;
            webView = null;
            try {
                pending.removeJavascriptInterface("BackgroundWeather");
                pending.stopLoading();
                pending.destroy();
            } catch (RuntimeException error) {
                Log.w("WeatherIcon", "Unable to destroy background weather view", error);
            }
        }
    }
}
