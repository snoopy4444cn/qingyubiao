package com.qingshi.weather;

public final class WeatherIconCode {
    private WeatherIconCode() {
    }

    public static String suffix(double temperatureC, String unit, int weatherCode, int isDay) {
        if (Double.isNaN(temperatureC) || Double.isInfinite(temperatureC)
                || (!"C".equals(unit) && !"F".equals(unit))) return "stale";
        long temperature = Math.round("F".equals(unit) ? temperatureC * 9 / 5 + 32 : temperatureC);
        if (temperature < -99 || temperature > 199) return "stale";
        String artwork = scene(weatherCode, isDay);
        // Reuse the installed generic cloud component for overcast weather.
        String component = "overcast".equals(artwork) ? "cloud" : artwork;
        return (temperature < 0 ? "n" + -temperature : "p" + temperature) + "_" + component;
    }

    public static String scene(int weatherCode, int isDay) {
        switch (weatherCode) {
            case 0:
                return isDay == 1 ? "clear" : isDay == 0 ? "night" : "unknown";
            case 1:
            case 2:
                return isDay == 1 ? "partly" : isDay == 0 ? "partly_night" : "unknown";
            case 3:
                return "overcast";
            case 45:
            case 48:
                return "fog";
            case 51:
            case 56:
            case 61:
            case 80:
                return "drizzle";
            case 53:
            case 63:
            case 66:
            case 81:
                return "rain";
            case 55:
            case 57:
            case 65:
            case 67:
            case 82:
                return "downpour";
            case 68:
            case 69:
            case 83:
            case 84:
                return "sleet";
            case 71:
            case 73:
            case 75:
            case 77:
            case 85:
            case 86:
                return "snow";
            case 95:
            case 96:
            case 99:
                return "storm";
            default:
                return "unknown";
        }
    }
}
