# moovmii — Factory Sample Test (App Version 1.1)

**Purpose:** install the moovmii app on one sample tablet, confirm it starts and runs as the only thing on the device, and complete one full setup. Please return the checklist in Section 6 with photos or short videos.

**Time Needed:** about 45 minutes for one tablet.

**Contact for Questions:** ______________________ (WeChat / email)

---

## 1. What You Need

| Item | Notes |
|---|---|
| 1 sample tablet | **Factory reset, with no Google account or any other account added.** |
| The moovmii app file (APK) | Two files are provided. Section 2 explains which one to use. |
| PC with `adb` and a USB data cable | Only needed for Method A. |
| Wi-Fi with internet | WPA/WPA2 password or open network. Login-page (hotel style) and enterprise 802.1x networks are not supported. |
| A mobile phone with a web browser | Any phone. It must be able to open `https://app.moovmii.com`. |
| An email address you can read on that phone | Used to sign in. A code is sent to it. |

**Before starting, open `https://app.moovmii.com` in a browser on your Wi-Fi.** If the page does not load on your network, stop and tell us.

## 2. Which App File to Use

| File | Use For |
|---|---|
| `app-arm64-v8a-debug.apk` | 64-bit ARM tablets |
| `app-armeabi-v7a-debug.apk` | 32-bit ARM tablets (also runs on 64-bit) |

To check: `adb shell getprop ro.product.cpu.abi`. If it prints `arm64-v8a`, use the first file. Otherwise use the second.

The app needs Android 7.0 or newer.

## 3. Install the App and Set It as Device Owner

The app must be set as **Device Owner**. Installing it alone is not enough: without Device Owner the tablet does not start directly in moovmii and Android stays reachable.

Use **Method A** (USB) or **Method B** (QR code). Please tell us which you used.

### Method A — USB (Recommended)

1. Factory reset the tablet. Go through first-time setup and **do not add any account**.
2. Enable Developer options (Settings → About tablet → tap **Build number** 7 times), then enable **USB debugging**.
3. Connect the tablet to the PC. Confirm it is listed:
   ```
   adb devices
   ```
4. Install the app, set Device Owner, start the app once, then reboot:
   ```
   adb install -r app-armeabi-v7a-debug.apk
   adb shell dpm set-device-owner com.moovmii.kiosk/.KioskDeviceAdminReceiver
   adb shell am start -n com.moovmii.kiosk/.MainActivity
   adb reboot
   ```
   (Use the arm64 file name if that is the file you chose.)

Expected result of the second command: `Success: Device owner set to package ...`

If it fails:

| Message | Fix |
|---|---|
| `there are already some accounts on the device` | Remove all accounts (Settings → Accounts), or factory reset again. |
| `already several users on the device` | Remove guest / extra users (Settings → System → Multiple users). |
| `already provisioned` | Factory reset and repeat. |

### Method B — QR Code at First Boot (No Cable)

We have not yet verified this method on your hardware. Use it only if you prefer a process without a cable.

1. Factory reset the tablet.
2. On the first welcome screen, tap the same spot **6 times**. Android opens QR setup and asks for Wi-Fi.
3. Scan the QR code in the file `moovmii-provisioning-qr.png`.
4. Android downloads the app (about 145 MB), sets it as Device Owner and starts moovmii.

The download comes from GitHub and may be slow or blocked on some networks. If it fails, use Method A.

## 4. Test Steps

Do these in order. Record each result in Section 6.

**T1 — Starts in moovmii.** After the reboot, the tablet must show the moovmii **WiFi Setup** screen ("Select a Network"). The Android home screen must not appear.

**T2 — Wi-Fi List.** Nearby networks appear in the list within about 10 seconds, with no Android permission pop-up.

**T3 — Connect to Wi-Fi.** Tap your network, enter the password, tap **Connect**. Within about 30 seconds the tablet leaves the Wi-Fi screen.

**T4 — Pairing Screen.** The tablet shows a QR code and a six-digit code.

**T5 — Pair with the Phone.**
1. Scan the QR code with the phone camera (or open `app.moovmii.com/pair` and type the six-digit code).
2. Tap **Enter Code To Continue**.
3. Under "or use your email", type your email address and tap **Email me a sign-in code**.
4. Open the email, type the code on the phone, tap **Continue**.

If the email does not arrive within 2 minutes, check the spam folder, then tell us.

**T6 — Setup on the Phone.** Enter exactly this test data:

| Screen | Enter |
|---|---|
| Location | **Home** |
| Address | `1 Union Square W, New York, NY 10003` |
| Transit | Select **Subway**, **NYC Busses** and **Citibike** |
| Subway | Select any **2** suggested platforms |
| Bus | Select **1** bus: **M14A** or **M14D** |
| Citibike | Select **1** nearby dock |
| Arrange your display | Leave the order as it is. Tap **Finish** |

The phone shows "All set!".

**T7 — Display Appears.** Within about 30 seconds the tablet shows the moovmii display: 4 items (2 subway, 1 bus, 1 Citi Bike) with arrival times in minutes, plus a clock and weather. Take a clear photo of this screen.

Note: a bus may show "--" during New York night hours. That is normal.

**T8 — Locked to moovmii.** Try to leave the app: swipe from every screen edge and press Home, Back and Recent apps. The tablet must stay in moovmii. No Android home screen, settings or notification panel.

**T9 — Restart.** Hold the power button and restart (or run `adb reboot`). The tablet must return to the moovmii display by itself, reconnect to Wi-Fi, and show arrival times again. Nobody touches the screen.

**T10 — Power Loss.** Power the tablet off completely. Disconnect the charger, wait 10 seconds, reconnect it. **Does the tablet turn on by itself?** Record yes or no. (We need "yes" for production. If the answer is no, tell us whether your firmware can enable this.)

**T11 — Wi-Fi Loss.** Turn off the Wi-Fi router. Within about 1 minute the tablet shows the WiFi Setup screen. Turn the router on again. The tablet returns to the moovmii display by itself.

**T12 — Brightness.** Tap the gear icon (bottom-right corner) → **Display & Brightness**. Drag the **Brightness** slider. The screen backlight must get darker and brighter.

**T13 — Change Wi-Fi.** Tap the gear icon → **WiFi**. The Wi-Fi screen opens and your network is marked **Connected**. Tap **Back to moovmii**. The display returns.

If you do not see the Brightness slider or the WiFi box, record that as a failure of T12 / T13.

## 5. Real Hardware Information

Please run these commands and send us the output as text:

```
adb shell getprop ro.build.version.release
adb shell getprop ro.build.version.sdk
adb shell getprop ro.product.cpu.abi
adb shell getprop ro.board.platform
adb shell cat /proc/meminfo | head -3
adb shell wm size
adb shell wm density
```

## 6. Checklist to Return

| # | Test | Pass / Fail | Notes |
|---|---|---|---|
| — | Install Method Used (A or B) | | |
| T1 | Starts in moovmii Wi-Fi screen | | |
| T2 | Wi-Fi list appears, no pop-up | | |
| T3 | Connects to Wi-Fi | | |
| T4 | Pairing screen with QR and code | | |
| T5 | Phone pairing and email sign-in | | |
| T6 | Phone setup completed | | |
| T7 | Display shows 4 items, clock, weather | | |
| T8 | Cannot leave moovmii | | |
| T9 | Returns to display after restart | | |
| T10 | Turns on when power is connected (yes / no) | | |
| T11 | Recovers after Wi-Fi loss | | |
| T12 | Brightness slider changes backlight | | |
| T13 | Wi-Fi screen opens and returns | | |

**Please Also Send:**
- A photo of the display from T7.
- A short video of T1–T4, of T8, and of T9.
- The command output from Section 5.
- For any failure: a photo or video, and what you saw on the screen.

## 7. After the Test

The sample is now paired to the email used in T5. Factory reset the tablet before using it for anything else. Do not ship this sample to a customer: this is a test build.
