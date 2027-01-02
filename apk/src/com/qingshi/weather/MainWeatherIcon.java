package com.qingshi.weather;

import android.app.job.JobInfo;
import android.app.job.JobScheduler;
import android.content.ComponentName;
import android.content.Context;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.util.Log;
import android.webkit.JavascriptInterface;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

public final class MainWeatherIcon {
    private static final Handler MAIN_HANDLER = new Handler(Looper.getMainLooper());
    private static int startedActivities;
    private static long switchGeneration;
    private static Runnable pendingSwitch;
    private final Context context;

    public MainWeatherIcon(Context context) {
        this.context = context.getApplicationContext();
    }

    static void activityStarted() {
        synchronized (WeatherIconState.LOCK) {
            startedActivities++;
            switchGeneration++;
            if (pendingSwitch != null) MAIN_HANDLER.removeCallbacks(pendingSwitch);
            pendingSwitch = null;
        }
    }

    static void activityStopped(Context context) {
        Context application = context.getApplicationContext();
        synchronized (WeatherIconState.LOCK) {
            if (startedActivities > 0) startedActivities--;
            if (startedActivities != 0) return;
            if (pendingSwitch != null) MAIN_HANDLER.removeCallbacks(pendingSwitch);
            long generation = ++switchGeneration;
            pendingSwitch = () -> new Thread(() -> {
                try {
                    synchronized (WeatherIconState.LOCK) {
                        if (startedActivities != 0 || switchGeneration != generation) return;
                        pendingSwitch = null;
                        expireIfNeeded(application);
                    }
                }
                catch (RuntimeException error) {
                    Log.w("WeatherIcon", "Unable to apply weather icon after leaving the page", error);
                }
            }, "weather-icon-switch").start();
            MAIN_HANDLER.postDelayed(pendingSwitch, 1500);
        }
    }

    public static void initialize(Context context) {
        Context application = context.getApplicationContext();
        new Thread(() -> {
            try {
                if (WeatherIconState.readConfig(application) == null) return;
                expireIfNeeded(application);
                WeatherUpdateJob.ensureScheduled(application);
            } catch (RuntimeException error) {
                Log.w("WeatherIcon", "Unable to restore weather icon updates", error);
            }
        }, "weather-icon-init").start();
    }

    @JavascriptInterface
    public String update(String payload) {
        try {
            boolean accepted;
            synchronized (WeatherIconState.LOCK) {
                WeatherIconState.updateForeground(context, payload);
                accepted = applyCurrentState(context);
            }
            try { WeatherUpdateJob.ensureScheduled(context); }
            catch (RuntimeException error) {
                Log.w("WeatherIcon", "Unable to schedule weather icon updates", error);
            }
            if (!accepted) return "failed";
            return scheduled(context) ? "updated" : "foreground-only";
        } catch (Exception error) {
            Log.w("WeatherIcon", "Unable to synchronize weather icon", error);
            return "failed";
        }
    }

    static boolean applyBackground(Context context, String expectedConfigSignature, String payload) throws org.json.JSONException {
        synchronized (WeatherIconState.LOCK) {
            if (!WeatherIconState.saveBackground(context, expectedConfigSignature, payload)) return false;
            return applyCurrentState(context);
        }
    }

    static void expireIfNeeded(Context context) {
        synchronized (WeatherIconState.LOCK) {
            if (WeatherIconState.readConfig(context) != null) applyCurrentState(context);
        }
    }

    private static boolean scheduled(Context context) {
        try {
            JobScheduler scheduler = (JobScheduler) context.getSystemService(Context.JOB_SCHEDULER_SERVICE);
            if (scheduler == null) return false;
            ComponentName service = new ComponentName(context, WeatherUpdateJob.class);
            for (JobInfo job : scheduler.getAllPendingJobs()) {
                if (service.equals(job.getService()) && job.isPeriodic()) return true;
            }
        } catch (RuntimeException error) {
            Log.w("WeatherIcon", "Unable to read weather job status", error);
        }
        return false;
    }

    private static boolean applyCurrentState(Context context) {
        // Foreground requests still save observations and schedule background updates.
        // Disabling an active launcher alias can close its activity even with DONT_KILL_APP.
        if (startedActivities > 0 || pendingSwitch != null) return true;
        WeatherIconState.Config config = WeatherIconState.readConfig(context);
        WeatherIconState.Observation observation = WeatherIconState.readObservation(context);
        String suffix = "stale";
        if (config != null && observation != null && !observation.forecastOnly) {
            long age = System.currentTimeMillis() / 1000 - observation.observedAt;
            if (age >= -600 && age <= 7200) {
                suffix = WeatherIconCode.suffix(observation.temperatureC, config.unit,
                        observation.weatherCode, observation.isDay);
            }
        }
        return selectComponent(context, suffix);
    }

    private static boolean selectComponent(Context context, String suffix) {
        String prefix = context.getPackageName() + ".";
        String target = prefix + "Icon_" + suffix;
        String initial = prefix + "LauncherDefault";
        SharedPreferences preferences = context.getSharedPreferences("weather_icon_components", Context.MODE_PRIVATE);
        String previous = preferences.getString("active", initial);
        String pending = preferences.getString("pending", "");
        PackageManager manager = context.getPackageManager();
        ComponentName targetComponent = new ComponentName(context.getPackageName(), target);
        try {
            if (target.equals(previous) && pending.isEmpty()
                    && manager.getComponentEnabledSetting(targetComponent) == PackageManager.COMPONENT_ENABLED_STATE_ENABLED) {
                return true;
            }
            if (!preferences.edit().putString("pending", target).commit()) return false;
            Map<String, Integer> states = new LinkedHashMap<>();
            states.put(initial, PackageManager.COMPONENT_ENABLED_STATE_DISABLED);
            if (knownComponent(previous, prefix)) states.put(previous, PackageManager.COMPONENT_ENABLED_STATE_DISABLED);
            if (knownComponent(pending, prefix)) states.put(pending, PackageManager.COMPONENT_ENABLED_STATE_DISABLED);
            states.put(target, PackageManager.COMPONENT_ENABLED_STATE_ENABLED);
            if (Build.VERSION.SDK_INT >= 33) {
                List<PackageManager.ComponentEnabledSetting> changes = new ArrayList<>();
                for (Map.Entry<String, Integer> state : states.entrySet()) {
                    changes.add(new PackageManager.ComponentEnabledSetting(
                            new ComponentName(context.getPackageName(), state.getKey()), state.getValue(), PackageManager.DONT_KILL_APP));
                }
                manager.setComponentEnabledSettings(changes);
            } else {
                manager.setComponentEnabledSetting(targetComponent, PackageManager.COMPONENT_ENABLED_STATE_ENABLED, PackageManager.DONT_KILL_APP);
                for (Map.Entry<String, Integer> state : states.entrySet()) {
                    if (!target.equals(state.getKey())) {
                        manager.setComponentEnabledSetting(new ComponentName(context.getPackageName(), state.getKey()),
                                state.getValue(), PackageManager.DONT_KILL_APP);
                    }
                }
            }
            preferences.edit().putString("active", target).remove("pending").commit();
            return true;
        } catch (RuntimeException error) {
            Log.w("WeatherIcon", "Unable to change launcher icon", error);
            return false;
        }
    }

    private static boolean knownComponent(String component, String prefix) {
        return (prefix + "LauncherDefault").equals(component) || component.startsWith(prefix + "Icon_");
    }
}
