import java.io.IOException;
import java.io.StringReader;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import javax.xml.XMLConstants;
import javax.xml.parsers.DocumentBuilderFactory;
import javax.xml.transform.OutputKeys;
import javax.xml.transform.Transformer;
import javax.xml.transform.TransformerFactory;
import javax.xml.transform.dom.DOMSource;
import javax.xml.transform.stream.StreamResult;
import org.w3c.dom.Document;
import org.w3c.dom.Element;
import org.w3c.dom.NodeList;
import org.xml.sax.InputSource;

public final class GenerateWeatherIcons {
    private static final String ANDROID = "http://schemas.android.com/apk/res/android";
    private static final String PACKAGE = "com.qingshi.weather";
    private static final int MAX_COMPONENTS = 4000;
    private static final String[] SCENES = {
        "clear", "night", "cloud", "partly", "partly_night", "drizzle",
        "rain", "downpour", "snow", "sleet", "storm", "fog", "unknown"
    };
    private static final String[] DIGITS = {
        "M8 0C2.8 0 0 4.4 0 12C0 19.6 2.8 24 8 24C13.2 24 16 19.6 16 12C16 4.4 13.2 0 8 0Z"
            + "M8 3.5C11 3.5 12.2 6.5 12.2 12C12.2 17.5 11 20.5 8 20.5C5 20.5 3.8 17.5 3.8 12C3.8 6.5 5 3.5 8 3.5Z",
        "M6.5 .4C7.8 -.4 10 .2 10 2V22C10 24.7 6 24.7 6 22V5.3L2.9 7.5C1.2 8.7 -.5 6.4 1.1 5.2Z",
        "M1.4 5.2C2.4 1.8 5.3 0 9 0C13.8 0 16.5 2.9 16.5 6.8C16.5 10.1 14.8 12.1 11.1 15.2L5 20.3H14.9"
            + "C17.3 20.3 17.3 24 14.9 24H2.1C.9 24 0 23.2 0 22C0 20.9 .5 20.2 1.3 19.5L8.6 13.1"
            + "C11.8 10.3 12.6 9 12.6 6.9C12.6 4.8 11.1 3.5 8.8 3.5C6.7 3.5 5.6 4.5 4.9 6.4C4.1 8.6 .6 7.5 1.4 5.2Z",
        "M1.5 3.7C3.1 1.2 5.9 0 9.1 0C13.7 0 16.6 2.5 16.6 6.5C16.6 9.1 15.3 10.8 13.1 11.6"
            + "C15.9 12.4 17.3 14.3 17.3 17.2C17.3 21.5 14 24.2 8.9 24.2C5.2 24.2 2.3 22.8 .7 20"
            + "C-.5 17.9 2.7 16.2 3.9 18.2C4.9 19.8 6.6 20.6 8.8 20.6C11.7 20.6 13.4 19.2 13.4 17"
            + "C13.4 14.8 11.8 13.5 8.8 13.5H7.4C5 13.5 5 10 7.4 10H8.9C11.4 10 12.8 8.8 12.8 6.8"
            + "C12.8 4.8 11.4 3.5 9 3.5C7.1 3.5 5.7 4.2 4.8 5.6C3.5 7.6 .3 5.8 1.5 3.7Z",
        "M10.5 1.3C11.1 .4 11.8 0 13 0C14.4 0 15.3 .9 15.3 2.4V15.4H16.6C19 15.4 19 18.9 16.6 18.9"
            + "H15.3V22.3C15.3 24.7 11.6 24.7 11.6 22.3V18.9H1.9C.4 18.9 -.6 17.3 .3 15.9Z"
            + "M11.6 5.9L4.8 15.4H11.6Z",
        "M3.4 .3H14.3C16.7 .3 16.7 3.9 14.3 3.9H5.4L4.9 9.2C6.2 8.7 7.7 8.5 9.1 8.5"
            + "C14.2 8.5 17.4 11.5 17.4 16C17.4 20.9 13.9 24.2 8.7 24.2C5 24.2 2.1 22.8 .6 20.3"
            + "C-.7 18.2 2.6 16.3 3.9 18.5C4.8 20 6.4 20.8 8.6 20.8C11.7 20.8 13.5 19 13.5 16.1"
            + "C13.5 13.5 11.8 11.9 8.8 11.9C7 11.9 5.7 12.4 4.5 13.1C3 14 .8 12.9 1 11.2L1.8 2.1C1.9 .9 2.4 .3 3.4 .3Z",
        "M14.8 1.8C13.2 .6 11.5 0 9.5 0C3.4 0 0 4.8 0 12.8C0 20.2 3.1 24.2 8.8 24.2"
            + "C13.9 24.2 17.2 20.9 17.2 16C17.2 11.4 14.3 8.4 9.7 8.4C7.4 8.4 5.5 9.2 3.9 10.7"
            + "C4.2 5.9 6.1 3.4 9.5 3.4C10.9 3.4 12.1 3.8 13.1 4.5C15.1 5.8 16.8 3.2 14.8 1.8Z"
            + "M8.8 11.8C11.7 11.8 13.4 13.4 13.4 16C13.4 18.9 11.7 20.7 8.8 20.7C6 20.7 4.1 18.6 4.1 15.6C4.1 13.3 6 11.8 8.8 11.8Z",
        "M1.9 .3H15.4C17.5 .3 18.4 2 17.4 3.8L7.5 22.9C6.3 25.2 2.8 23.6 4 21.3L13 3.9H1.9C-.6 3.9 -.6 .3 1.9 .3Z",
        "M8.8 0C3.6 0 .6 2.6 .6 6.6C.6 9.1 1.8 10.7 4 11.8C1.3 12.9 0 14.9 0 17.6C0 21.9 3.3 24.4 8.8 24.4"
            + "C14.3 24.4 17.6 21.9 17.6 17.6C17.6 14.9 16.3 12.9 13.6 11.8C15.8 10.7 17 9.1 17 6.6C17 2.6 14 0 8.8 0Z"
            + "M8.8 3.3C11.6 3.3 13.3 4.6 13.3 6.8C13.3 8.9 11.7 10.2 8.8 10.2C5.9 10.2 4.3 8.9 4.3 6.8C4.3 4.6 6 3.3 8.8 3.3Z"
            + "M8.8 13.6C12 13.6 13.8 15 13.8 17.5C13.8 19.9 12 21.2 8.8 21.2C5.6 21.2 3.8 19.9 3.8 17.5C3.8 15 5.6 13.6 8.8 13.6Z",
        "M2.4 22.4C4 23.6 5.8 24.2 7.8 24.2C13.8 24.2 17.2 19.5 17.2 11.6C17.2 4 14.2 0 8.5 0"
            + "C3.3 0 0 3.4 0 8.3C0 12.9 3 15.9 7.5 15.9C9.8 15.9 11.8 15 13.3 13.6C13 18.3 11.2 20.8 7.8 20.8"
            + "C6.5 20.8 5.2 20.4 4.2 19.7C2.1 18.4 .4 21 2.4 22.4Z"
            + "M8.5 3.4C11.2 3.4 13.2 5.5 13.2 8.5C13.2 10.9 11.2 12.5 8.5 12.5C5.6 12.5 3.8 10.9 3.8 8.3C3.8 5.3 5.5 3.4 8.5 3.4Z"
    };
    private static final float[] ADVANCES = { 19, 12, 19.5f, 19.5f, 20, 19.5f, 19.5f, 19.5f, 19.5f, 19.5f };
    private static final String HEADER = "<?xml version=\"1.0\" encoding=\"utf-8\"?>\n";

    public static void main(String[] arguments) throws Exception {
        if (arguments.length != 3) {
            throw new IllegalArgumentException(
                    "Usage: java tools/GenerateWeatherIcons.java source-manifest resource-directory output-manifest");
        }
        Path sourceManifest = Path.of(arguments[0]).toAbsolutePath().normalize();
        Path resources = Path.of(arguments[1]).toAbsolutePath().normalize();
        Path outputManifest = Path.of(arguments[2]).toAbsolutePath().normalize();
        if (sourceManifest.equals(outputManifest)) {
            throw new IllegalArgumentException("Source and output manifests must be different files");
        }
        DocumentBuilderFactory parser = DocumentBuilderFactory.newInstance();
        parser.setNamespaceAware(true);
        parser.setFeature(XMLConstants.FEATURE_SECURE_PROCESSING, true);
        parser.setFeature("http://apache.org/xml/features/disallow-doctype-decl", true);
        Document manifest = parser.newDocumentBuilder().parse(sourceManifest.toFile());
        if (!PACKAGE.equals(manifest.getDocumentElement().getAttribute("package"))) {
            throw new IllegalArgumentException("Unexpected manifest package");
        }
        NodeList applications = manifest.getElementsByTagName("application");
        if (applications.getLength() != 1) throw new IllegalArgumentException("Expected one application");
        Element application = (Element) applications.item(0);
        removeGeneratedAliases(application);
        int components = 299 * SCENES.length + 1;
        for (String tag : List.of("activity", "activity-alias", "service", "receiver", "provider")) {
            components += application.getElementsByTagName(tag).getLength();
        }
        if (components > MAX_COMPONENTS) {
            throw new IllegalArgumentException("Too many application components: " + components
                    + " (maximum " + MAX_COMPONENTS + ")");
        }
        Artwork artwork = new Artwork(parser, artworkFile(sourceManifest));
        for (String directory : List.of("drawable", "drawable-v24", "mipmap-anydpi", "mipmap-anydpi-v26")) {
            Path output = resources.resolve(directory);
            Files.createDirectories(output);
            try (var generated = Files.newDirectoryStream(output, "weather_live_*.xml")) {
                for (Path file : generated) Files.delete(file);
            }
        }
        write(resources.resolve("drawable/weather_live_background.xml"), HEADER
                + "<shape xmlns:android=\"" + ANDROID + "\" android:shape=\"rectangle\">\n"
                + "    <size android:width=\"108dp\" android:height=\"108dp\" />\n"
                + "    <corners android:radius=\"25dp\" />\n"
                + "    <gradient android:angle=\"315\" android:startColor=\"#24C4BD\" android:endColor=\"#12558E\" />\n"
                + "</shape>\n");
        for (String scene : SCENES) {
            write(resources.resolve("drawable/weather_live_scene_" + scene + ".xml"), sceneVector(scene, artwork, false));
            write(resources.resolve("drawable-v24/weather_live_scene_" + scene + ".xml"), sceneVector(scene, artwork, true));
        }
        int aliases = 0;
        for (int temperature = -99; temperature <= 199; temperature++) {
            String token = temperature < 0 ? "n" + -temperature : "p" + temperature;
            write(resources.resolve("drawable/weather_live_temp_" + token + ".xml"),
                    temperatureVector(Integer.toString(temperature)));
            for (String scene : SCENES) {
                String icon = "weather_live_" + token + "_" + scene;
                writeCombination(resources, icon, "weather_live_temp_" + token, scene);
                appendAlias(manifest, application, "Icon_" + token + "_" + scene, icon);
                aliases++;
            }
        }
        write(resources.resolve("drawable/weather_live_temp_stale.xml"), temperatureVector("--"));
        writeCombination(resources, "weather_live_stale", "weather_live_temp_stale", "unknown");
        appendAlias(manifest, application, "Icon_stale", "weather_live_stale");
        aliases++;
        Files.createDirectories(outputManifest.getParent());
        TransformerFactory transformers = TransformerFactory.newInstance();
        transformers.setFeature(XMLConstants.FEATURE_SECURE_PROCESSING, true);
        Transformer transformer = transformers.newTransformer();
        transformer.setOutputProperty(OutputKeys.ENCODING, "utf-8");
        transformer.setOutputProperty(OutputKeys.INDENT, "yes");
        transformer.setOutputProperty("{http://xml.apache.org/xslt}indent-amount", "4");
        transformer.transform(new DOMSource(manifest), new StreamResult(outputManifest.toFile()));
        System.out.println("Generated " + aliases + " weather aliases, 300 temperature vectors and " + SCENES.length + " weather vectors");
    }

    private static void removeGeneratedAliases(Element application) {
        NodeList aliases = application.getElementsByTagName("activity-alias");
        List<Element> generated = new ArrayList<>();
        for (int index = 0; index < aliases.getLength(); index++) {
            Element alias = (Element) aliases.item(index);
            String name = alias.getAttributeNS(ANDROID, "name");
            if (name.startsWith(".")) name = PACKAGE + name;
            if (name.equals(PACKAGE + ".Icon_stale")
                    || name.matches("com\\.qingshi\\.weather\\.Icon_[np][0-9]+_(" + String.join("|", SCENES) + "|overcast)")) {
                generated.add(alias);
            }
        }
        for (Element alias : generated) application.removeChild(alias);
    }

    private static void appendAlias(Document manifest, Element application, String name, String icon) {
        Element alias = manifest.createElement("activity-alias");
        attribute(alias, "name", PACKAGE + "." + name);
        attribute(alias, "enabled", "false");
        attribute(alias, "exported", "true");
        attribute(alias, "targetActivity", ".LauncherActivity");
        attribute(alias, "label", "@string/app_name");
        attribute(alias, "icon", "@mipmap/" + icon);
        attribute(alias, "roundIcon", "@mipmap/" + icon);
        Element filter = manifest.createElement("intent-filter");
        Element action = manifest.createElement("action");
        attribute(action, "name", "android.intent.action.MAIN");
        Element category = manifest.createElement("category");
        attribute(category, "name", "android.intent.category.LAUNCHER");
        filter.appendChild(action);
        filter.appendChild(category);
        alias.appendChild(filter);
        application.appendChild(alias);
    }

    private static void attribute(Element element, String name, String value) {
        element.setAttributeNS(ANDROID, "android:" + name, value);
    }

    private static void writeCombination(Path resources, String icon, String temperature, String scene)
            throws IOException {
        String foreground = icon + "_foreground";
        write(resources.resolve("drawable/" + foreground + ".xml"), HEADER
                + "<layer-list xmlns:android=\"" + ANDROID + "\">\n"
                + "    <item android:drawable=\"@drawable/weather_live_scene_" + scene + "\" />\n"
                + "    <item android:drawable=\"@drawable/" + temperature + "\" />\n"
                + "</layer-list>\n");
        write(resources.resolve("mipmap-anydpi/" + icon + ".xml"), HEADER
                + "<layer-list xmlns:android=\"" + ANDROID + "\">\n"
                + "    <item android:drawable=\"@drawable/weather_live_background\" />\n"
                + "    <item android:drawable=\"@drawable/" + foreground + "\" />\n"
                + "</layer-list>\n");
        write(resources.resolve("mipmap-anydpi-v26/" + icon + ".xml"), HEADER
                + "<adaptive-icon xmlns:android=\"" + ANDROID + "\">\n"
                + "    <background android:drawable=\"@drawable/weather_live_background\" />\n"
                + "    <foreground android:drawable=\"@drawable/" + foreground + "\" />\n"
                + "</adaptive-icon>\n");
    }

    private static String temperatureVector(String number) {
        float width = 0;
        for (int index = 0; index < number.length(); index++) {
            char digit = number.charAt(index);
            width += digit == '-' ? 11.5f : ADVANCES[digit - '0'];
        }
        width += 8;
        float scale = Math.min(1.1f, 50 / width);
        StringBuilder artwork = new StringBuilder();
        float cursor = 0;
        for (int index = 0; index < number.length(); index++) {
            char digit = number.charAt(index);
            if (digit == '-') {
                artwork.append(group(fill("#FFFFFF", "M1.8 10.4H6.2A1.8 1.8 0 0 1 6.2 14H1.8A1.8 1.8 0 0 1 1.8 10.4Z"), cursor, 0, 1));
                cursor += 11.5f;
            } else {
                artwork.append(group(fill("#FFFFFF", DIGITS[digit - '0']), cursor, 0, 1));
                cursor += ADVANCES[digit - '0'];
            }
        }
        artwork.append(group(fill("#FFFFFF", "M7 3.5A3.5 3.5 0 1 1 0 3.5A3.5 3.5 0 1 1 7 3.5Z"
                + "M5.1 3.5A1.6 1.6 0 1 0 1.9 3.5A1.6 1.6 0 1 0 5.1 3.5Z"), cursor, 0, 1));
        return vectorStart() + "    <group android:translateX=\"" + decimal(54 - width * scale / 2)
                + "\" android:translateY=\"" + decimal(62.5f - 12.2f * scale) + "\" android:scaleX=\""
                + decimal(scale) + "\" android:scaleY=\"" + decimal(scale) + "\">\n"
                + artwork + "    </group>\n</vector>\n";
    }

    private static String sceneVector(String scene, Artwork artwork, boolean gradients) {
        String sun = artwork.primitive("sun-disc", null, gradients) + artwork.primitive("sun-rays", null, gradients);
        String moon = artwork.primitive("crescent", null, gradients)
                + group(artwork.primitive("star", null, gradients), 84, 31, 1)
                + group(artwork.primitive("star", null, gradients), 67, 47, 1);
        String cloud = artwork.primitive("puff", "url(#day-cloud)", gradients);
        String darkCloud = artwork.primitive("puff", "url(#rain-cloud)", gradients);
        String flake = artwork.primitive("flake", null, gradients);
        String content;
        switch (scene) {
            case "clear": content = sun; break;
            case "night": content = moon; break;
            case "partly":
            case "partly_night":
                content = group("partly_night".equals(scene) ? moon : sun, 34, 1, .7f)
                        + group(cloud, 2, 25, .89f);
                break;
            // Keep the 1.6.0 component name so existing launcher entries survive updates.
            case "cloud":
                content = group(artwork.primitive("puff", "#9ab7d0", gradients), 32, -5, .77f)
                        + group(cloud, -3, 21, .92f);
                break;
            case "snow":
                content = cloud + group(flake, 34, 86, 1) + group(flake, 60, 95, 1) + group(flake, 85, 87, 1);
                break;
            case "sleet":
                content = cloud + stroke("#8BE4FF", 6, "M36 84l-5 12M72 84l-5 12")
                        + group(flake, 52, 93, 1) + group(flake, 88, 93, 1);
                break;
            case "fog":
                content = group(cloud, 10, -3, .83f) + stroke("#73a4ba", 6, "M17 65h74M32 91h65M39 78h64");
                break;
            case "unknown": content = stroke("#9fbac4", 12, "M38 54h.1M60 54h.1M82 54h.1"); break;
            case "drizzle":
            case "rain":
            case "downpour":
            case "storm":
                boolean storm = "storm".equals(scene);
                int[] drops = storm ? new int[]{36, 86}
                        : "downpour".equals(scene) ? new int[]{28, 44, 60, 76, 92} : new int[]{36, 61, 86};
                StringBuilder precipitation = new StringBuilder("drizzle".equals(scene) ? cloud : darkCloud);
                for (int position : drops) {
                    precipitation.append(stroke("#8BE4FF", "drizzle".equals(scene) ? 4.5f : 6, "M" + position + " 84l-5 12"));
                }
                if (storm) precipitation.append(artwork.gradientPath("M58 52h21L64 74h12l-28 32 8-24H43Z",
                        "sunlight", new Bounds(43, 52, 79, 106), gradients));
                content = precipitation.toString();
                break;
            default: throw new IllegalArgumentException("Unknown scene " + scene);
        }
        return vectorStart() + group(content, 38.1f, 20.6f, .265f) + "</vector>\n";
    }

    private static String group(String content, float translateX, float translateY, float scale) {
        return "    <group android:translateX=\"" + decimal(translateX) + "\" android:translateY=\"" + decimal(translateY)
                + "\" android:scaleX=\"" + decimal(scale) + "\" android:scaleY=\"" + decimal(scale) + "\">\n"
                + content + "    </group>\n";
    }

    private static Path artworkFile(Path manifest) {
        for (Path directory = manifest.getParent(); directory != null; directory = directory.getParent()) {
            Path candidate = directory.resolve("index.html");
            if (Files.isRegularFile(candidate)) return candidate;
        }
        Path candidate = Path.of("index.html").toAbsolutePath().normalize();
        if (Files.isRegularFile(candidate)) return candidate;
        throw new IllegalArgumentException("Cannot find index.html weather artwork");
    }

    private static final class Artwork {
        private final Map<String, Element> elements = new HashMap<>();

        Artwork(DocumentBuilderFactory parser, Path htmlFile) throws Exception {
            String html = Files.readString(htmlFile, StandardCharsets.UTF_8);
            int start = html.indexOf("<svg class=\"weather-art\"");
            int end = start < 0 ? -1 : html.indexOf("</svg>", start);
            if (start < 0 || end < 0) throw new IllegalArgumentException("Missing shared weather artwork");
            Document document = parser.newDocumentBuilder().parse(new InputSource(new StringReader(html.substring(start, end + 6))));
            NodeList nodes = document.getElementsByTagName("*");
            for (int index = 0; index < nodes.getLength(); index++) {
                Element element = (Element) nodes.item(index);
                if (element.hasAttribute("id")) elements.put(element.getAttribute("id"), element);
            }
        }

        String primitive(String id, String fillOverride, boolean gradients) {
            return primitive(element(id), fillOverride, gradients);
        }

        private String primitive(Element element, String fillOverride, boolean gradients) {
            if ("g".equals(element.getTagName())) {
                StringBuilder content = new StringBuilder();
                NodeList children = element.getChildNodes();
                for (int index = 0; index < children.getLength(); index++) {
                    if (children.item(index) instanceof Element) {
                        content.append(primitive((Element) children.item(index), fillOverride, gradients));
                    }
                }
                return content.toString();
            }
            String data = element.getAttribute("d");
            Bounds bounds;
            if ("circle".equals(element.getTagName())) {
                float centerX = Float.parseFloat(element.getAttribute("cx"));
                float centerY = Float.parseFloat(element.getAttribute("cy"));
                float radius = Float.parseFloat(element.getAttribute("r"));
                data = "M" + decimal(centerX + radius) + " " + decimal(centerY) + "a" + decimal(radius) + " "
                        + decimal(radius) + " 0 1 1 " + decimal(-2 * radius) + " 0a" + decimal(radius) + " "
                        + decimal(radius) + " 0 1 1 " + decimal(2 * radius) + " 0Z";
                bounds = new Bounds(centerX - radius, centerY - radius, centerX + radius, centerY + radius);
            } else if ("puff".equals(element.getAttribute("id"))) {
                bounds = new Bounds(13.5f, 16.15f, 107, 76);
            } else {
                bounds = new Bounds(19, 12, 103, 96);
            }
            if (data.isEmpty()) throw new IllegalArgumentException("Unsupported artwork primitive " + element.getTagName());
            String paint = fillOverride == null ? element.getAttribute("fill") : fillOverride;
            if (paint.startsWith("url(#") && paint.endsWith(")")) {
                return gradientPath(data, paint.substring(5, paint.length() - 1), bounds, gradients);
            }
            StringBuilder attributes = new StringBuilder();
            if (!paint.isEmpty() && !"none".equals(paint)) attributes.append(" android:fillColor=\"").append(color(paint)).append('"');
            if (element.hasAttribute("opacity")) attributes.append(" android:fillAlpha=\"").append(element.getAttribute("opacity")).append('"');
            boolean snowflake = "flake".equals(element.getAttribute("id"));
            if (element.hasAttribute("stroke")) attributes.append(" android:strokeColor=\"")
                    .append(snowflake ? "#E4FAFF" : color(element.getAttribute("stroke"))).append('"');
            if (element.hasAttribute("stroke-width")) attributes.append(" android:strokeWidth=\"")
                    .append(snowflake ? "4.2" : element.getAttribute("stroke-width")).append('"');
            if (element.hasAttribute("stroke-linecap")) attributes.append(" android:strokeLineCap=\"").append(element.getAttribute("stroke-linecap")).append('"');
            return "    <path android:pathData=\"" + data + "\"" + attributes + " />\n";
        }

        String gradientPath(String data, String name, Bounds bounds, boolean gradients) {
            Element gradient = element(name);
            NodeList stops = gradient.getElementsByTagName("stop");
            if (stops.getLength() < 2) throw new IllegalArgumentException("Incomplete weather gradient " + name);
            String startColor = color(((Element) stops.item(0)).getAttribute("stop-color"));
            String endColor = color(((Element) stops.item(stops.getLength() - 1)).getAttribute("stop-color"));
            if (!gradients) {
                String highlight = "M" + decimal(bounds.left) + " " + decimal(bounds.top) + "H" + decimal(bounds.right)
                        + "V" + decimal(bounds.top + bounds.height() * .42f) + "Q" + decimal(bounds.left + bounds.width() * .5f)
                        + " " + decimal(bounds.top + bounds.height() * .7f) + " " + decimal(bounds.left)
                        + " " + decimal(bounds.top + bounds.height() * .47f) + "Z";
                return fill(blend(startColor, endColor, .38f), data) + "    <group>\n"
                        + "        <clip-path android:pathData=\"" + data + "\" />\n"
                        + "        <path android:pathData=\"" + highlight + "\" android:fillColor=\"" + startColor
                        + "\" android:fillAlpha=\"0.65\" />\n    </group>\n";
            }
            StringBuilder content = new StringBuilder("    <path android:pathData=\"").append(data)
                    .append("\">\n        <aapt:attr name=\"android:fillColor\">\n            <gradient android:type=\"linear\"")
                    .append(" android:startX=\"").append(decimal(bounds.left + fraction(gradient, "x1", 0) * bounds.width()))
                    .append("\" android:startY=\"").append(decimal(bounds.top + fraction(gradient, "y1", 0) * bounds.height()))
                    .append("\" android:endX=\"").append(decimal(bounds.left + fraction(gradient, "x2", 1) * bounds.width()))
                    .append("\" android:endY=\"").append(decimal(bounds.top + fraction(gradient, "y2", 0) * bounds.height())).append("\">\n");
            for (int index = 0; index < stops.getLength(); index++) {
                Element stop = (Element) stops.item(index);
                content.append("                <item android:offset=\"").append(decimal(fraction(stop, "offset", 0)))
                        .append("\" android:color=\"").append(color(stop.getAttribute("stop-color"))).append("\" />\n");
            }
            return content + "            </gradient>\n        </aapt:attr>\n    </path>\n";
        }

        private Element element(String id) {
            Element element = elements.get(id);
            if (element == null) throw new IllegalArgumentException("Missing weather artwork " + id);
            return element;
        }
    }

    private static final class Bounds {
        final float left;
        final float top;
        final float right;
        final float bottom;

        Bounds(float left, float top, float right, float bottom) {
            this.left = left;
            this.top = top;
            this.right = right;
            this.bottom = bottom;
        }

        float width() { return right - left; }
        float height() { return bottom - top; }
    }

    private static float fraction(Element element, String attribute, float fallback) {
        String value = element.getAttribute(attribute);
        return value.isEmpty() ? fallback : value.endsWith("%")
                ? Float.parseFloat(value.substring(0, value.length() - 1)) / 100 : Float.parseFloat(value);
    }

    private static String color(String value) {
        if (value.matches("#[0-9a-fA-F]{3}")) {
            return "#" + value.charAt(1) + value.charAt(1) + value.charAt(2) + value.charAt(2) + value.charAt(3) + value.charAt(3);
        }
        return value;
    }

    private static String blend(String start, String end, float weight) {
        int startColor = Integer.parseInt(start.substring(1), 16);
        int endColor = Integer.parseInt(end.substring(1), 16);
        int result = 0;
        for (int shift = 0; shift <= 16; shift += 8) {
            int before = startColor >> shift & 255;
            int after = endColor >> shift & 255;
            result |= Math.round(before + (after - before) * weight) << shift;
        }
        return String.format(Locale.ROOT, "#%06X", result);
    }

    private static String fill(String color, String path) {
        return "    <path android:fillColor=\"" + color + "\" android:pathData=\"" + path + "\" />\n";
    }

    private static String stroke(String color, float width, String path) {
        return "    <path android:strokeColor=\"" + color + "\" android:strokeWidth=\"" + decimal(width)
                + "\" android:strokeLineCap=\"round\" android:strokeLineJoin=\"round\" android:pathData=\"" + path + "\" />\n";
    }

    private static String vectorStart() {
        return HEADER + "<vector xmlns:android=\"" + ANDROID
                + "\" xmlns:aapt=\"http://schemas.android.com/aapt"
                + "\" android:width=\"108dp\" android:height=\"108dp\" android:viewportWidth=\"108\" android:viewportHeight=\"108\">\n";
    }

    private static String decimal(float value) {
        return String.format(Locale.ROOT, "%.4f", value);
    }

    private static void write(Path target, String content) throws IOException {
        Files.writeString(target, content, StandardCharsets.UTF_8);
    }
}
