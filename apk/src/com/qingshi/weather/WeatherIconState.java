package com.qingshi.weather;

import android.content.Context;
import android.content.SharedPreferences;
import java.util.Arrays;
import java.util.HashSet;
import java.util.Set;
import java.util.TimeZone;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

public final class WeatherIconState {
    static final Object LOCK = new Object();
    private static final String PREFERENCES = "weather_icon";
    private static final long FRESH_SECONDS = 2 * 60 * 60;
    private static final Set<String> SOURCES = new HashSet<>(Arrays.asList(
            "open-meteo", "wttr", "china-weather", "qweather"));
    private static final Set<String> TIMEZONES = new HashSet<>(Arrays.asList(TimeZone.getAvailableIDs()));

    private WeatherIconState() {
    }

    public static Config readConfig(Context context) {
        synchronized (LOCK) {
            return config(preferences(context));
        }
    }

    public static Observation readObservation(Context context) {
        synchronized (LOCK) {
            SharedPreferences preferences = preferences(context);
            Config config = config(preferences);
            return config == null ? null : observation(preferences, config);
        }
    }

    public static boolean updateForeground(Context context, String payload) throws JSONException {
        if (payload == null || payload.length() > 8192) throw new IllegalArgumentException();
        JSONObject data = new JSONObject(payload);
        Config incomingConfig = new Config(data);
        Observation incoming = new Observation(incomingConfig, data);
        synchronized (LOCK) {
            SharedPreferences preferences = preferences(context);
            Observation existing = observation(preferences, incomingConfig);
            SharedPreferences.Editor editor = preferences.edit().putString("config", incomingConfig.toJson().toString());
            if (shouldReplace(existing, incoming)) {
                editor.putString("observation", incoming.toJson().toString())
                        .putString("observation_location", incomingConfig.locationSignature);
            }
            editor.apply();
            return true;
        }
    }

    public static boolean saveBackground(Context context, String expectedSignature, String payload) throws JSONException {
        if (payload == null || payload.length() > 8192) throw new IllegalArgumentException();
        JSONObject data = new JSONObject(payload);
        synchronized (LOCK) {
            SharedPreferences preferences = preferences(context);
            Config config = config(preferences);
            if (config == null || !config.signature.equals(expectedSignature)) return false;
            Observation incoming = new Observation(config, data);
            long now = System.currentTimeMillis() / 1000;
            if (!incoming.forecastOnly && (incoming.observedAt > now + 600
                    || now - incoming.observedAt > FRESH_SECONDS)) return false;
            if (incoming.forecastOnly && Math.abs(now - incoming.observedAt) > 3 * 60 * 60) return false;
            if (incoming.cached) return false;
            Observation existing = observation(preferences, config);
            if (!shouldReplace(existing, incoming)) return false;
            preferences.edit().putString("observation", incoming.toJson().toString())
                    .putString("observation_location", config.locationSignature).apply();
            return true;
        }
    }

    private static SharedPreferences preferences(Context context) {
        return context.getSharedPreferences(PREFERENCES, Context.MODE_PRIVATE);
    }

    private static Config config(SharedPreferences preferences) {
        try {
            String value = preferences.getString("config", null);
            return value == null ? null : new Config(new JSONObject(value));
        } catch (JSONException | RuntimeException error) {
            return null;
        }
    }

    private static Observation observation(SharedPreferences preferences, Config config) {
        try {
            String value = preferences.getString("observation", null);
            if (value == null) return null;
            String location = preferences.getString("observation_location", "");
            if (location.isEmpty()) {
                Config storedConfig = config(preferences);
                if (storedConfig == null || !storedConfig.locationSignature.equals(config.locationSignature)) return null;
            }
            if (!location.isEmpty() && !location.equals(config.locationSignature)) return null;
            Observation observation = new Observation(new JSONObject(value));
            return Math.abs(observation.latitude - config.latitude) < .001
                    && Math.abs(observation.longitude - config.longitude) < .001 ? observation : null;
        } catch (JSONException | RuntimeException error) {
            return null;
        }
    }

    private static boolean shouldReplace(Observation existing, Observation incoming) {
        if (existing == null) return true;
        long now = System.currentTimeMillis() / 1000;
        boolean existingActual = !existing.forecastOnly && existing.observedAt <= now + 600
                && now - existing.observedAt <= FRESH_SECONDS;
        boolean incomingActual = !incoming.forecastOnly && incoming.observedAt <= now + 600
                && now - incoming.observedAt <= FRESH_SECONDS;
        if (incomingActual && !existingActual) return true;
        if (existingActual && !incomingActual) return false;
        if (incomingActual && !incoming.cached && !incoming.actualSource.equals(existing.actualSource)) return true;
        if (incoming.observedAt < existing.observedAt) return false;
        if (incoming.observedAt == existing.observedAt && incoming.cached && !existing.cached) return false;
        return true;
    }

    private static boolean finite(double value) {
        return !Double.isNaN(value) && !Double.isInfinite(value);
    }

    private static String string(JSONObject data, String key, int maximum) throws JSONException {
        Object value = data.get(key);
        if (!(value instanceof String) || ((String) value).length() > maximum) throw new IllegalArgumentException();
        return ((String) value).replaceAll("[\\p{Cntrl}]+", " ").trim();
    }

    private static String optionalString(JSONObject data, String key, int maximum, String fallback) throws JSONException {
        return data.has(key) ? string(data, key, maximum) : fallback;
    }

    private static double number(JSONObject data, String key, double minimum, double maximum) throws JSONException {
        Object value = data.get(key);
        if (!(value instanceof Number)) throw new IllegalArgumentException();
        double number = ((Number) value).doubleValue();
        if (!finite(number) || number < minimum || number > maximum) throw new IllegalArgumentException();
        return number;
    }

    private static boolean bool(JSONObject data, String key) throws JSONException {
        Object value = data.get(key);
        if (!(value instanceof Boolean)) throw new IllegalArgumentException();
        return (Boolean) value;
    }

    private static int daylight(JSONObject data) throws JSONException {
        double value = number(data, "isDay", -1, 1);
        if (value != -1 && value != 0 && value != 1) throw new IllegalArgumentException();
        return (int) value;
    }

    private static int weatherCode(JSONObject data) {
        Object value = data.opt("weatherCode");
        if (!(value instanceof Number)) return -1;
        double number = ((Number) value).doubleValue();
        return finite(number) && number >= 0 && number <= 99 && number == Math.floor(number) ? (int) number : -1;
    }

    public static final class Config {
        public final double latitude;
        public final double longitude;
        public final String city;
        public final String timezone;
        public final String unit;
        public final String source;
        public final String activeSource;
        public final String country;
        public final String admin1;
        public final String chinaCityId;
        public final String locationSignature;
        public final String signature;

        private Config(JSONObject data) throws JSONException {
            latitude = number(data, "latitude", -90, 90);
            longitude = number(data, "longitude", -180, 180);
            city = string(data, "city", 100);
            String selectedTimezone = string(data, "timezone", 100);
            timezone = TIMEZONES.contains(selectedTimezone) ? selectedTimezone : "UTC";
            unit = string(data, "unit", 1);
            source = string(data, "source", 32);
            activeSource = optionalString(data, "activeSource", 32, source);
            country = optionalString(data, "country", 100, "");
            admin1 = optionalString(data, "admin1", 100, "");
            chinaCityId = optionalString(data, "chinaCityId", 9, "");
            if (city.isEmpty() || (!"C".equals(unit) && !"F".equals(unit)) || !SOURCES.contains(source)
                    || !SOURCES.contains(activeSource) || (!chinaCityId.isEmpty() && !chinaCityId.matches("[0-9]{9}"))) {
                throw new IllegalArgumentException();
            }
            locationSignature = new JSONArray().put(latitude).put(longitude).put(city)
                    .put(country).put(admin1).put(chinaCityId).toString();
            signature = toJson().toString();
        }

        private JSONObject toJson() throws JSONException {
            return new JSONObject().put("latitude", latitude).put("longitude", longitude)
                    .put("city", city).put("timezone", timezone).put("unit", unit).put("source", source)
                    .put("activeSource", activeSource).put("country", country).put("admin1", admin1)
                    .put("chinaCityId", chinaCityId);
        }
    }

    public static final class Observation {
        public final double latitude;
        public final double longitude;
        public final double temperatureC;
        public final int weatherCode;
        public final int isDay;
        public final long observedAt;
        public final String actualSource;
        public final String condition;
        public final boolean cached;
        public final boolean forecastOnly;

        private Observation(Config config, JSONObject data) throws JSONException {
            this(config.latitude, config.longitude, number(data, "temperatureC", -100, 100),
                    weatherCode(data), daylight(data),
                    (long) number(data, "observedAt", 1, 9999999999d),
                    string(data, "activeSource", 32), string(data, "condition", 100),
                    bool(data, "cached"), bool(data, "forecastOnly"));
            if (!SOURCES.contains(actualSource)) throw new IllegalArgumentException();
        }

        private Observation(JSONObject data) throws JSONException {
            this(number(data, "latitude", -90, 90), number(data, "longitude", -180, 180),
                    number(data, "temperatureC", -100, 100),
                    weatherCode(data), daylight(data),
                    (long) number(data, "observedAt", 1, 9999999999d),
                    string(data, "actualSource", 32), string(data, "condition", 100),
                    bool(data, "cached"), bool(data, "forecastOnly"));
            if (!SOURCES.contains(actualSource)) throw new IllegalArgumentException();
        }

        private Observation(double latitude, double longitude, double temperatureC, int weatherCode,
                int isDay, long observedAt, String actualSource, String condition, boolean cached, boolean forecastOnly) {
            this.latitude = latitude;
            this.longitude = longitude;
            this.temperatureC = temperatureC;
            this.weatherCode = weatherCode;
            this.isDay = isDay;
            this.observedAt = observedAt;
            this.actualSource = actualSource;
            this.condition = condition;
            this.cached = cached;
            this.forecastOnly = forecastOnly;
        }

        private JSONObject toJson() throws JSONException {
            return new JSONObject().put("latitude", latitude).put("longitude", longitude)
                    .put("temperatureC", temperatureC).put("weatherCode", weatherCode).put("isDay", isDay)
                    .put("observedAt", observedAt).put("actualSource", actualSource).put("condition", condition)
                    .put("cached", cached).put("forecastOnly", forecastOnly);
        }
    }
}
