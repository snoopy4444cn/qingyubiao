const { after, before, test } = require('node:test');
const assert = require('node:assert/strict');
const { mkdtempSync, mkdirSync, writeFileSync, rmSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join, dirname, resolve } = require('node:path');
const { spawnSync } = require('node:child_process');

const root = resolve(__dirname, '..');
const available = ['javac', 'java'].every(command => spawnSync(command, ['-version']).status === 0);
let temporary;
function run(command, args) {
  const result = spawnSync(command, args, { cwd: root, encoding: 'utf8', timeout: 30000 });
  assert.equal(result.status, 0, result.error || result.stderr || result.stdout);
  return result.stdout.trim();
}

before(() => {
  if (!available) return;
  temporary = mkdtempSync(join(tmpdir(), 'weather-icon-lifecycle-'));
  const sources = {
    'android/os/Looper.java': `package android.os;
public class Looper { public static Looper getMainLooper() { return new Looper(); } }`,
    'android/os/Bundle.java': 'package android.os; public class Bundle {}',
    'android/os/Build.java': `package android.os;
public class Build { public static class VERSION { public static int SDK_INT = 33; } }`,
    'android/os/Handler.java': `package android.os;
import java.util.*;
public class Handler {
    static final List<Runnable> queue = new ArrayList<>();
    public Handler(Looper looper) {}
    public boolean postDelayed(Runnable task, long delay) {
        if (delay < 1000) throw new AssertionError("Switch must wait for page exit");
        queue.add(task); return true;
    }
    public void removeCallbacks(Runnable task) { queue.remove(task); }
    public static void drain() throws Exception {
        List<Runnable> pending = new ArrayList<>(queue); queue.clear();
        for (Runnable task : pending) task.run();
        for (Thread thread : Thread.getAllStackTraces().keySet()) {
            if (thread.getName().startsWith("weather-icon-")) {
                thread.join(5000);
                if (thread.isAlive()) throw new AssertionError("Worker did not finish");
            }
        }
    }
}`,
    'android/content/SharedPreferences.java': `package android.content;
public interface SharedPreferences {
    String getString(String key, String fallback);
    Editor edit();
    interface Editor { Editor putString(String key, String value); Editor remove(String key); boolean commit(); }
}`,
    'android/content/ComponentName.java': `package android.content;
public class ComponentName {
    public final String name;
    public ComponentName(Context context, Class<?> type) { name = type.getName(); }
    public ComponentName(String pkg, String name) { this.name = name; }
    public boolean equals(Object other) { return other instanceof ComponentName && name.equals(((ComponentName) other).name); }
    public int hashCode() { return name.hashCode(); }
}`,
    'android/content/Context.java': `package android.content;
import android.content.pm.PackageManager;
public abstract class Context {
    public static final int MODE_PRIVATE = 0;
    public static final String JOB_SCHEDULER_SERVICE = "jobscheduler";
    public Context getApplicationContext() { return this; }
    public String getPackageName() { return "com.qingshi.weather"; }
    public abstract SharedPreferences getSharedPreferences(String name, int mode);
    public abstract PackageManager getPackageManager();
    public abstract Object getSystemService(String name);
}`,
    'android/content/Intent.java': `package android.content;
public class Intent {
    public static final int FLAG_ACTIVITY_NEW_TASK = 0x10000000;
    public static final int FLAG_ACTIVITY_CLEAR_TOP = 0x04000000;
    public static final int FLAG_ACTIVITY_SINGLE_TOP = 0x20000000;
    public final Class<?> target; public int flags;
    public Intent(Context context, Class<?> target) { this.target = target; }
    public Intent addFlags(int flags) { this.flags |= flags; return this; }
}`,
    'android/app/Activity.java': `package android.app;
import android.content.*;
import android.content.pm.PackageManager;
public class Activity extends Context {
    public Intent launched; public boolean finished;
    protected void onCreate(android.os.Bundle state) {}
    public void startActivity(Intent intent) { launched = intent; }
    public void finish() { finished = true; }
    public SharedPreferences getSharedPreferences(String name, int mode) { return null; }
    public PackageManager getPackageManager() { return null; }
    public Object getSystemService(String name) { return null; }
}`,
    'android/content/pm/PackageManager.java': `package android.content.pm;
import android.content.ComponentName;
import java.util.*;
public class PackageManager {
    public static final int COMPONENT_ENABLED_STATE_ENABLED = 1;
    public static final int COMPONENT_ENABLED_STATE_DISABLED = 2;
    public static final int DONT_KILL_APP = 1;
    public final Map<String, Integer> states = new HashMap<>();
    public volatile int writes;
    public int getComponentEnabledSetting(ComponentName name) { return states.getOrDefault(name.name, 0); }
    public void setComponentEnabledSetting(ComponentName name, int state, int flags) {
        states.put(name.name, state); writes++;
    }
    public void setComponentEnabledSettings(List<ComponentEnabledSetting> changes) {
        for (ComponentEnabledSetting change : changes) setComponentEnabledSetting(change.name, change.state, change.flags);
    }
    public static class ComponentEnabledSetting {
        final ComponentName name; final int state; final int flags;
        public ComponentEnabledSetting(ComponentName name, int state, int flags) {
            this.name = name; this.state = state; this.flags = flags;
        }
    }
}`,
    'android/app/job/JobInfo.java': `package android.app.job;
import android.content.*;
public class JobInfo {
    public ComponentName getService() { return new ComponentName("com.qingshi.weather", "com.qingshi.weather.WeatherUpdateJob"); }
    public boolean isPeriodic() { return true; }
}`,
    'android/app/job/JobScheduler.java': `package android.app.job;
import java.util.*;
public class JobScheduler { public List<JobInfo> getAllPendingJobs() { return Collections.singletonList(new JobInfo()); } }`,
    'android/util/Log.java': `package android.util;
public class Log { public static int w(String tag, String message, Throwable error) { throw new AssertionError(message, error); } }`,
    'android/webkit/JavascriptInterface.java': 'package android.webkit; public @interface JavascriptInterface {}',
    'org/json/JSONException.java': 'package org.json; public class JSONException extends Exception {}',
    'com/qingshi/weather/MainActivity.java': 'package com.qingshi.weather; public class MainActivity extends android.app.Activity {}',
    'com/qingshi/weather/WeatherUpdateJob.java': `package com.qingshi.weather;
public class WeatherUpdateJob { public static int schedules; public static void ensureScheduled(android.content.Context context) { schedules++; } }`,
    'com/qingshi/weather/WeatherIconState.java': `package com.qingshi.weather;
import android.content.Context;
public class WeatherIconState {
    public static final Object LOCK = new Object();
    static final Config config = new Config(); static final Observation observation = new Observation();
    public static Config readConfig(Context context) { return config; }
    public static Observation readObservation(Context context) { return observation; }
    public static void updateForeground(Context context, String payload) { observation.temperatureC = Double.parseDouble(payload); }
    public static boolean saveBackground(Context context, String signature, String payload) { updateForeground(context, payload); return true; }
    public static class Config { public String unit = "C"; }
    public static class Observation {
        public double temperatureC; public int weatherCode = 3; public int isDay = 1;
        public boolean forecastOnly; public long observedAt = System.currentTimeMillis() / 1000;
    }
}`,
    'com/qingshi/weather/IconLifecycleTest.java': `package com.qingshi.weather;
import android.app.job.JobScheduler;
import android.content.*;
import android.content.pm.PackageManager;
import android.os.Handler;
import java.util.*;

public final class IconLifecycleTest {
    static final class Preferences implements SharedPreferences, SharedPreferences.Editor {
        final Map<String, String> values = new HashMap<>();
        public String getString(String key, String fallback) { return values.getOrDefault(key, fallback); }
        public SharedPreferences.Editor edit() { return this; }
        public SharedPreferences.Editor putString(String key, String value) { values.put(key, value); return this; }
        public SharedPreferences.Editor remove(String key) { values.remove(key); return this; }
        public boolean commit() { return true; }
    }
    static final class Application extends Context {
        final Preferences preferences = new Preferences(); final PackageManager manager = new PackageManager();
        public SharedPreferences getSharedPreferences(String name, int mode) { return preferences; }
        public PackageManager getPackageManager() { return manager; }
        public Object getSystemService(String name) { return new JobScheduler(); }
    }
    static void check(boolean condition, String message) { if (!condition) throw new AssertionError(message); }
    public static void main(String[] args) throws Exception {
        Application app = new Application(); MainWeatherIcon bridge = new MainWeatherIcon(app);
        if (args.length > 1) android.os.Build.VERSION.SDK_INT = Integer.parseInt(args[1]);
        MainWeatherIcon.activityStarted();
        check(bridge.update("10").equals("updated"), "Foreground must still persist data and register jobs");
        if ("visible".equals(args[0])) {
            MainWeatherIcon.initialize(app); Handler.drain();
            MainWeatherIcon.applyBackground(app, "signature", "20");
            MainWeatherIcon.expireIfNeeded(app);
            check(app.manager.writes == 0, "Startup, foreground, background and expiry must never toggle a visible entry");
            check(WeatherIconState.observation.temperatureC == 20, "Deferred background data must be preserved");
            check(WeatherUpdateJob.schedules > 0, "Jobs must still be scheduled");
        } else if ("latest".equals(args[0])) {
            bridge.update("20"); MainWeatherIcon.activityStopped(app);
            MainWeatherIcon.applyBackground(app, "signature", "20");
            MainWeatherIcon.expireIfNeeded(app);
            check(app.manager.writes == 0, "Leaving the page must not toggle the entry synchronously");
            Handler.drain();
            check(app.preferences.values.get("active").endsWith("Icon_p20_cloud"), "Apply latest observation after page exit");
            check(app.manager.states.get("com.qingshi.weather.LauncherDefault") == 2, "Old entry must be disabled");
            int writes = app.manager.writes; MainWeatherIcon.expireIfNeeded(app);
            check(app.manager.writes == writes, "Unchanged state must not toggle again");
            MainWeatherIcon.applyBackground(app, "signature", "21");
            check(app.preferences.values.get("active").endsWith("Icon_p21_cloud"), "Background updates must continue when page is closed");
        } else if ("return".equals(args[0])) {
            MainWeatherIcon.activityStopped(app); MainWeatherIcon.activityStarted(); Handler.drain();
            check(app.manager.writes == 0, "Quickly returning must cancel a pending icon switch");
            MainWeatherIcon.activityStarted(); MainWeatherIcon.activityStopped(app); Handler.drain();
            check(app.manager.writes == 0, "Another visible activity must block the switch");
            MainWeatherIcon.activityStopped(app); Handler.drain();
            check(app.manager.writes > 0, "Switch after last activity stops");
        } else if ("launch".equals(args[0])) {
            LauncherActivity launcher = new LauncherActivity(); launcher.onCreate(null);
            check(launcher.finished, "Trampoline must finish before resume");
            check(launcher.launched.target == MainActivity.class, "Use stable explicit activity");
            check((launcher.launched.flags & Intent.FLAG_ACTIVITY_NEW_TASK) != 0, "Stable page must get its own task");
            check((launcher.launched.flags & Intent.FLAG_ACTIVITY_CLEAR_TOP) != 0, "Reuse existing weather page");
            check((launcher.launched.flags & Intent.FLAG_ACTIVITY_SINGLE_TOP) != 0, "Avoid duplicate page");
        }
        System.out.println("PASS " + args[0]);
    }
}`
  };
  const paths = Object.entries(sources).map(([name, contents]) => {
    const file = join(temporary, name); mkdirSync(dirname(file), { recursive: true }); writeFileSync(file, contents); return file;
  });
  run('javac', ['--release', '8', '-d', temporary, ...paths,
    ...['MainWeatherIcon', 'WeatherIconCode', 'LauncherActivity'].map(name => join(root, `apk/src/com/qingshi/weather/${name}.java`))]);
});
after(() => { if (temporary) rmSync(temporary, { recursive: true, force: true }); });

for (const [scenario, title] of [
  ['visible', '启动、刷新、后台回调和过期检查不会切换仍显示的页面入口'],
  ['latest', '离开页面后应用最新温度，后续后台更新仍正常且相同状态不重复切换'],
  ['return', '快速返回或仍有其他页面可见时取消桌面图标切换'],
  ['launch', '桌面入口跳转到稳定天气页面并结束自身']
]) {
  test(title, { skip: !available && '需要 Java 验证原生生命周期' }, () => {
    for (const api of [23, 33]) {
      assert.equal(run('java', ['-cp', temporary, 'com.qingshi.weather.IconLifecycleTest', scenario, String(api)]), `PASS ${scenario}`);
    }
  });
}
