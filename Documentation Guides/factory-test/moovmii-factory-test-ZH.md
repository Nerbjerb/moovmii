# moovmii — 工厂样机测试（应用版本 1.1）

**目的：** 在一台样机上安装 moovmii 应用，确认设备开机后直接进入并只运行 moovmii，并完成一次完整的设置流程。请填写第 6 节的检查表，并附照片或短视频发回给我们。

**所需时间：** 一台平板约 45 分钟。

**联系人：** ______________________（微信 / 邮箱）

---

## 1. 需要准备

| 项目 | 说明 |
|---|---|
| 1 台样机平板 | **已恢复出厂设置，未添加 Google 账号或任何其他账号。** |
| moovmii 应用文件（APK） | 共提供两个文件，第 2 节说明如何选择。 |
| 装有 `adb` 的电脑和 USB 数据线 | 仅方法 A 需要。 |
| 可上网的 WiFi | WPA/WPA2 密码网络或开放网络。不支持需要网页登录的网络（酒店式）和企业 802.1x 网络。 |
| 一部带浏览器的手机 | 任何手机均可，必须能打开 `https://app.moovmii.com`。 |
| 一个可在该手机上查收的邮箱 | 用于登录，系统会向该邮箱发送验证码。 |

**开始之前，请先在贵司 WiFi 下用浏览器打开 `https://app.moovmii.com`。** 如果页面无法打开，请停止测试并告知我们。

## 2. 选择应用文件

| 文件 | 适用于 |
|---|---|
| `app-arm64-v8a-debug.apk` | 64 位 ARM 平板 |
| `app-armeabi-v7a-debug.apk` | 32 位 ARM 平板（64 位也可运行） |

查看方法：`adb shell getprop ro.product.cpu.abi`。如果输出 `arm64-v8a`，使用第一个文件；否则使用第二个文件。

应用要求 Android 7.0 或更高版本。

## 3. 安装应用并设置为 Device Owner（设备所有者）

应用必须被设置为 **Device Owner**。仅安装应用是不够的：没有 Device Owner 权限，平板开机不会直接进入 moovmii，用户仍然可以进入 Android 系统。

请使用**方法 A**（USB）或**方法 B**（二维码），并告诉我们使用了哪一种。

### 方法 A — USB（推荐）

1. 将平板恢复出厂设置。完成首次开机设置，**不要添加任何账号**。
2. 打开开发者选项（设置 → 关于平板电脑 → 连续点击**版本号** 7 次），然后打开 **USB 调试**。
3. 将平板连接到电脑，确认设备已列出：
   ```
   adb devices
   ```
4. 安装应用，设置 Device Owner，启动应用一次，然后重启：
   ```
   adb install -r app-armeabi-v7a-debug.apk
   adb shell dpm set-device-owner com.moovmii.kiosk/.KioskDeviceAdminReceiver
   adb shell am start -n com.moovmii.kiosk/.MainActivity
   adb reboot
   ```
   （如果选择的是 arm64 文件，请使用对应的文件名。）

第二条命令的预期结果：`Success: Device owner set to package ...`

如果失败：

| 提示信息 | 解决方法 |
|---|---|
| `there are already some accounts on the device` | 删除所有账号（设置 → 账号），或重新恢复出厂设置。 |
| `already several users on the device` | 删除访客 / 其他用户（设置 → 系统 → 多用户）。 |
| `already provisioned` | 恢复出厂设置后重试。 |

### 方法 B — 首次开机扫描二维码（无需数据线）

此方法我们尚未在贵司硬件上验证。仅在贵司希望使用无数据线流程时采用。

1. 将平板恢复出厂设置。
2. 在首次开机的欢迎界面，在同一位置连续点击 **6 次**。Android 会打开二维码设置并要求连接 WiFi。
3. 扫描文件 `moovmii-provisioning-qr.png` 中的二维码。
4. Android 会下载应用（约 145 MB），将其设置为 Device Owner 并启动 moovmii。

应用从 GitHub 下载，在某些网络下可能较慢或无法访问。如果下载失败，请改用方法 A。

## 4. 测试步骤

请按顺序进行，并将每项结果记录在第 6 节。

**T1 — 开机进入 moovmii。** 重启后，平板必须显示 moovmii 的 **WiFi Setup** 界面（"Select a Network"）。不得出现 Android 桌面。

**T2 — WiFi 列表。** 约 10 秒内列表中出现附近的网络，且不弹出 Android 权限提示框。

**T3 — 连接 WiFi。** 点击贵司网络，输入密码，点击 **Connect**。约 30 秒内平板离开 WiFi 界面。

**T4 — 配对界面。** 平板显示一个二维码和一个六位数字代码。

**T5 — 用手机配对。**
1. 用手机相机扫描二维码（或打开 `app.moovmii.com/pair` 并输入六位代码）。
2. 点击 **Enter Code To Continue**。
3. 在 "or use your email" 下方输入邮箱地址，点击 **Email me a sign-in code**。
4. 打开邮件，在手机上输入验证码，点击 **Continue**。

如果 2 分钟内没有收到邮件，请先检查垃圾邮件箱，然后告知我们。

**T6 — 在手机上完成设置。** 请严格按以下测试数据填写：

| 界面 | 填写内容 |
|---|---|
| Location（位置） | **Home** |
| Address（地址） | `1 Union Square W, New York, NY 10003` |
| Transit（交通方式） | 选择 **Subway**、**NYC Busses** 和 **Citibike** |
| Subway（地铁） | 任选 **2** 个推荐站台 |
| Bus（公交） | 选择 **1** 条公交线路：**M14A** 或 **M14D** |
| Citibike（共享单车） | 选择 **1** 个附近的站点 |
| Arrange your display（排列显示） | 保持原有顺序，点击 **Finish** |

手机显示 "All set!"。

**T7 — 显示主界面。** 约 30 秒内，平板显示 moovmii 主界面：4 个项目（2 个地铁、1 个公交、1 个 Citibike），带有以分钟为单位的到站时间，以及时钟和天气。请为该界面拍一张清晰的照片。

注意：在纽约夜间时段，公交可能显示 "--"，属于正常现象。

**T8 — 锁定在 moovmii。** 尝试退出应用：从屏幕每条边向内滑动，按主页键、返回键和最近任务键。平板必须始终停留在 moovmii，不得出现 Android 桌面、设置或通知栏。

**T9 — 重启。** 长按电源键并重启（或执行 `adb reboot`）。平板必须自动回到 moovmii 主界面，自动重新连接 WiFi，并再次显示到站时间。整个过程无人触碰屏幕。

**T10 — 断电。** 将平板完全关机。拔掉充电器，等待 10 秒后重新接上。**平板是否自动开机？** 请记录"是"或"否"。（量产时我们需要"是"。如果为"否"，请告知贵司固件是否可以开启此功能。）

**T11 — WiFi 中断。** 关闭 WiFi 路由器。约 1 分钟内平板显示 WiFi Setup 界面。重新打开路由器，平板自动回到 moovmii 主界面。

**T12 — 亮度。** 点击右下角的齿轮图标 → **Display & Brightness**。拖动 **Brightness** 滑块，屏幕背光必须随之变暗和变亮。

**T13 — 更换 WiFi。** 点击齿轮图标 → **WiFi**。WiFi 界面打开，贵司网络标记为 **Connected**。点击 **Back to moovmii**，主界面恢复显示。

如果看不到 Brightness 滑块或 WiFi 方框，请将 T12 / T13 记录为失败。

## 5. 真实硬件信息

请执行以下命令，并将输出结果以文本形式发给我们：

```
adb shell getprop ro.build.version.release
adb shell getprop ro.build.version.sdk
adb shell getprop ro.product.cpu.abi
adb shell getprop ro.board.platform
adb shell cat /proc/meminfo | head -3
adb shell wm size
adb shell wm density
```

## 6. 需返回的检查表

| 编号 | 测试项 | 通过 / 失败 | 备注 |
|---|---|---|---|
| — | 使用的安装方法（A 或 B） | | |
| T1 | 开机进入 moovmii WiFi 界面 | | |
| T2 | 出现 WiFi 列表，无弹窗 | | |
| T3 | 成功连接 WiFi | | |
| T4 | 显示带二维码和代码的配对界面 | | |
| T5 | 手机配对及邮箱登录 | | |
| T6 | 手机设置完成 | | |
| T7 | 主界面显示 4 个项目、时钟、天气 | | |
| T8 | 无法退出 moovmii | | |
| T9 | 重启后自动回到主界面 | | |
| T10 | 接通电源后自动开机（是 / 否） | | |
| T11 | WiFi 中断后自动恢复 | | |
| T12 | 亮度滑块可调节背光 | | |
| T13 | WiFi 界面可打开并返回 | | |

**另请发送：**
- T7 主界面的照片。
- T1–T4、T8 和 T9 的短视频。
- 第 5 节的命令输出。
- 如有任何失败项：照片或视频，以及屏幕上显示的内容。

## 7. 测试结束后

该样机已与 T5 中使用的邮箱配对。在用于其他用途之前，请将平板恢复出厂设置。请勿将该样机发给客户：这是测试版本。
