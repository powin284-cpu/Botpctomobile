# AxBot Android 🤖

Mineflayer Bot Manager ported to Android via **nodejs-mobile-android**.

## วิธีใช้ (ใช้ GitHub Actions อัตโนมัติ)

### 1. Push ขึ้น GitHub
```bash
git init
git add .
git commit -m "Initial AxBot Android port"
git remote add origin https://github.com/YOUR_USERNAME/axbot-android.git
git push -u origin main
```

### 2. ดู Actions
- ไป GitHub repo → **Actions** tab
- รอ build ~10-15 นาที
- Download APK จาก **Artifacts** section

### 3. ติดตั้ง APK
```
Settings → Install Unknown Apps → เปิดให้ Browser/Files ติดตั้งได้
```

## Architecture

```
Android APK
├── BotService (Foreground Service)
│   └── nodejs-mobile-android
│       └── server.js (Mineflayer bot backend)
│           └── PORT 3000
└── MainActivity
    └── WebView → localhost:3000
        └── ui-next/dist (React UI)
```

## โครงสร้างไฟล์
```
├── android/                    ← Android project
│   ├── app/
│   │   ├── build.gradle
│   │   └── src/main/
│   │       ├── java/com/axbot/
│   │       │   ├── MainActivity.kt
│   │       │   └── BotService.kt
│   │       ├── assets/nodejs-assets/  ← bot code (copy จาก nodejs-assets/)
│   │       └── AndroidManifest.xml
│   └── settings.gradle
├── nodejs-assets/              ← bot source (จาก asar)
│   ├── server.js
│   ├── router.js
│   ├── ui-next/dist/
│   ├── node_modules/
│   └── android-bridge.js       ← Android entry point
└── .github/workflows/build.yml ← Auto build APK
```

## Requirements
- Android 7.0+ (API 24)
- ARM64, ARMv7, หรือ x86_64
- Internet permission

## Build Locally
```bash
cd android
./gradlew assembleDebug
# APK: android/app/build/outputs/apk/debug/app-debug.apk
```
