# 晴雨表

晴雨表是一款中文天气应用。网页版和 Android 版共用同一套界面，支持城市搜索、定位、收藏和天气缓存。

- 查看天气实况、未来 24 小时的分时预报和多日预报。
- 风向袋随风力大小展开，箭头指向风吹去的方向。比如东北风的箭头指向西南 ↙。
- 可切换中国天气网、Open-Meteo、wttr.in 和和风天气。数据源不可用时，应用会尝试备用来源，并标注实际来源或缓存状态。
- Android 版支持配置和风天气账号，查看当地气象预警和防御指南。

## 在浏览器中预览

在项目根目录启动本地静态服务器。例如，已安装 Python 3 时可以运行以下命令。

```sh
python3 -m http.server 8000 --bind 127.0.0.1
```

用浏览器打开 `http://127.0.0.1:8000/`。部分数据源受浏览器跨域限制，预览时可选择 Open-Meteo。和风天气账号设置和预警查询使用 Android 原生接口。

## 构建 Android 调试包

项目使用 `build.sh` 在 Termux 中打包。需要 JDK 21、`aapt2`、`d8`、`apksigner`、`zip` 和 Android SDK Platform 36 的 `android.jar`。

首次构建时，将 `android.jar` 放在 `.build/android.jar`，并在本机生成调试签名。以下示例假设 `ANDROID_HOME` 指向 Android SDK 目录。

```sh
mkdir -p .build
cp "$ANDROID_HOME/platforms/android-36/android.jar" .build/android.jar
if [ ! -f .build/debug.keystore ]; then
  keytool -genkeypair -keystore .build/debug.keystore -alias androiddebugkey \
    -keyalg RSA -keysize 2048 -validity 10000 -storepass android -keypass android \
    -dname "CN=Android Debug,O=Android,C=US"
fi
sh build.sh
```

后续构建只需运行 `sh build.sh`。脚本会复制根目录的网页文件到 `apk/assets/`，生成并验证 `晴雨表-debug.apk`。请保留自己的调试签名，以便覆盖安装。不要将调试签名用于正式发布。

## 和风天气设置

在 Android 版中选择和风天气，或在 2.5 秒内连续点按天气来源标签 5 次，输入自己的 API Host 和 API Key。密钥通过 Android Keystore 加密后保存在设备上。查询会消耗对应账号的接口额度。

## 测试

使用带有内置测试运行器和 Fetch API 的 Node.js，在项目根目录运行以下命令。

```sh
node --test tests/*.cjs
```

## 源码结构

| 路径 | 内容 |
| --- | --- |
| `index.html`、`style.css`、`app.js` | 界面、交互和天气展示 |
| `providers.js`、`china-cities.js` | 天气数据源适配和城市索引 |
| `apk/src/`、`apk/res/`、`apk/AndroidManifest.xml` | Android WebView、原生接口、资源和权限 |
| `tests/` | 数据解析、预警和风力卡片测试 |
