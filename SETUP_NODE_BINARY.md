# วิธี Setup Node.js Binary ใน APK

## ต้องทำก่อน build APK

### 1. โหลด Node.js binary

ไปที่ https://nodejs.org/en/download/releases/ โหลด Node.js LTS สำหรับ Android (Linux binary)

**ต้องการ 3 ABI:**
- arm64-v8a → `node-v20.x.x-linux-arm64.tar.gz` → extract แล้วเอา `bin/node`
- armeabi-v7a → `node-v20.x.x-linux-armv7l.tar.gz` → extract แล้วเอา `bin/node`
- x86_64 → `node-v20.x.x-linux-x64.tar.gz` → extract แล้วเอา `bin/node`

**หรือ build slim node binary:**
```bash
# วิธีง่าย: โหลด prebuilt จาก unofficial android builds
# https://github.com/nicholasgillard/nodejs-android-arm64 (arm64)
```

### 2. วาง binary ในโปรเจค

```
android/app/src/main/assets/
├── node/
│   ├── arm64-v8a/
│   │   └── node          ← ไฟล์ binary (ไม่มี .exe)
│   ├── armeabi-v7a/
│   │   └── node
│   └── x86_64/
│       └── node
└── nodejs-assets/        ← JS files อยู่ที่นี่แล้ว (copy มาจาก nodejs-assets/)
```

### 3. Copy nodejs-assets เข้า assets folder

```bash
cp -r nodejs-assets android/app/src/main/assets/nodejs-assets
```

### 4. Build APK

```bash
cd android
./gradlew assembleDebug
```

APK จะอยู่ที่: `android/app/build/outputs/apk/debug/app-debug.apk`

## หมายเหตุ

- Node binary แต่ละตัวหนัก ~40MB → APK รวมจะ ~120MB+
- ถ้าต้องการเบา ให้ build APK แยกต่อ ABI: `./gradlew assembleDebug -PabiFilter=arm64-v8a`
- `aaptOptions { noCompress "node" }` ป้องกัน gradle compress binary (จะรันไม่ได้ถ้าถูก compress)
