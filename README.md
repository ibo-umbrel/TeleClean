# TeleClean mobile

TeleClean reviews and cleans Telegram chats directly from an Android or iOS device.

## Run locally

Use Node.js 22.13 or later and pnpm 11.4.0. Android builds require Android Studio, the SDK and a JDK configured for Expo SDK 58. iOS builds require macOS and Xcode 26.4 or later. Use an Expo development build for native modules and device authentication.

The project uses pnpm's hoisted layout and shorter CMake object paths on Windows. If Ninja still hits the path limit, build from a short checkout path such as `C:\tc`. [CMake object paths](https://cmake.org/cmake/help/latest/variable/CMAKE_OBJECT_PATH_MAX.html)

```powershell
pnpm install --frozen-lockfile
Copy-Item .env.example .env
pnpm android
```

Fill in `EXPO_PUBLIC_TELEGRAM_API_ID` and `EXPO_PUBLIC_TELEGRAM_API_HASH` in the root `.env` before building locally or starting Metro. Get app credentials from Telegram's API development tools. They identify the application and are extractable from the compiled app. Telegram account credentials and authorization strings never belong in `.env`. [Telegram API credentials](https://core.telegram.org/api/obtaining_api_id)

Run `pnpm ios` on macOS, or use `pnpm start` after installing a development build. The app uses Expo 58.0.26, React Native 0.88.1, React 19.3.0, Expo Router 58.0.32 and teleproto 1.234.0. [Expo SDK 58](https://docs.expo.dev/versions/v58.0.0/)

## EAS Build

Run the pnpm build scripts from the project root. The app configuration targets `@iboumbrel/teleclean`. The profiles use Expo SDK 58 build images and Corepack reads the pnpm version from `package.json`.

| Profile | Android | iOS |
| --- | --- | --- |
| `development` | `pnpm build:android:development` | `pnpm build:ios:development` |
| `preview` | `pnpm build:android` | `pnpm build:ios` |
| `production` | `pnpm build:android:production` | `pnpm build:ios:production` |

Development builds use Metro. Preview builds include the JavaScript bundle and produce an installable APK on Android. Production builds use store distribution and increment the platform build number on Expo. For iOS internal distribution, register your test devices and use the signing prompts from EAS CLI. [Expo build profiles](https://docs.expo.dev/build/eas-json/) · [App version management](https://docs.expo.dev/build-reference/app-versions/)

In the Expo project dashboard, set `EXPO_PUBLIC_TELEGRAM_API_ID` and `EXPO_PUBLIC_TELEGRAM_API_HASH` in the EAS environment selected by the build profile. The build checks both variables before bundling so an APK or iOS build cannot ship without sign-in configuration. Rebuild existing standalone installs after changing these variables. The root `.env` is for Metro and local builds. The upload excludes local environment files, signing files, and generated native projects. EAS regenerates Android and iOS from `app.json`. [EAS environment variables](https://docs.expo.dev/eas/environment-variables/) · [EAS upload exclusions](https://docs.expo.dev/build-reference/easignore/)

The scripts use EAS CLI 27.11.0. In a checkout without Git metadata, they automatically select EAS's no-VCS mode and package the project root.

### Build from GitHub

Commit the root app to GitHub, including `app.json`, `eas.json`, `package.json`, `pnpm-lock.yaml`, and `pnpm-workspace.yaml`. Git ignores local settings, credentials, build outputs, and generated native projects. Expo generates the native projects from the tracked app configuration and plugins.

In [TeleClean's Expo GitHub settings](https://expo.dev/accounts/iboumbrel/projects/teleclean/github), install the Expo GitHub App, link the repository, and leave **Base directory** blank to use the repository root. Clear any previous `mobile` setting. [Expo GitHub App setup](https://docs.expo.dev/build/building-from-github/)

Before using **Build from GitHub**, complete one successful EAS build through the CLI for each platform you want to build from GitHub. This lets you set up the platform's signing credentials in EAS. Set the Telegram variables in the Expo environment for the profile you intend to use. Then select the branch, platform, and profile on the Expo **Builds** page. [Expo GitHub build prerequisites](https://docs.expo.dev/build/building-from-github/#prerequisites)

### EAS Workflows

The GitHub triggers below apply once the repository is linked in Expo and the workflow files are on the default branch. [Expo Workflows setup](https://docs.expo.dev/eas/workflows/get-started/#automate-workflows-with-github-events)

| Workflow | GitHub trigger | Behavior |
| --- | --- | --- |
| `development.yml` | Pull requests and pushes to `main` | Runs type-checking, lint, and tests. Builds only the missing Android, iOS device, and iOS Simulator development clients. |
| `preview.yml` | Pushes to any branch | Feature branches publish to `preview/<branch>` for compatible development clients. On `main`, each platform either gets a new standalone preview build or an update on the shared `preview` channel. The standalone previews target Android and iOS Simulator. |
| `production.yml` | Pushes to `main` | For each platform, builds and submits a new store binary if needed. If a compatible store build exists, publishes an OTA update to the `production` channel. |

Expo Fingerprint checks compatibility per platform and build profile. JavaScript-only changes can reuse the matching native build. OTA updates require a new install that includes Expo Update and the appropriate runtime. The Android and iOS preview and production updates each use their matching Expo environment and validate the Telegram API settings before publishing. [Expo Fingerprint](https://docs.expo.dev/versions/latest/sdk/fingerprint/) · [Expo Update runtime versions](https://docs.expo.dev/eas-update/runtime-versions/)

Before activating the GitHub triggers, configure EAS build signing for device and store binaries. Register iOS development devices and provision the development profile. Production submission requires a Google Play service account for Android and an App Store Connect API key and `submit.production.ios.ascAppId` in `eas.json` for iOS. Store binaries are uploaded through Expo Submit. Review and release new store versions in the store consoles as appropriate. [Google Play submission](https://docs.expo.dev/submit/android/) · [App Store submission](https://docs.expo.dev/submit/ios/)

## Cleaning

Search a nonempty keyword in chat names and public usernames, including archived dialogs. Review, remove or restore matches, and confirm the exact selection. Owner and unknown-ownership chats are excluded before results and rechecked with Telegram immediately before each leave. Administrator-only membership remains eligible.

- **Groups** leave a basic group or supergroup using the signed-in membership.
- **Channels** unsubscribe from a broadcast channel.
- **Personal** deletes a user or bot conversation for the signed-in account. Telegram's revoke flag is disabled. Saved Messages, secret chats and inaccessible peers are excluded. [Telegram history deletion](https://core.telegram.org/method/messages.deleteHistory)

Cleaning is sequential and foreground-only. Stop waits for the active request. Network uncertainty is reported separately from failure and is never replayed automatically. Flood waits pause the event. An interrupted process restores a counts-only checkpoint and marks a pending request uncertain. A new search and confirmation are required to take any further action. Telegram dialog responses include top-message records that its paginator uses. TeleClean does not search messages or request conversation history for discovery.

## Sessions and privacy

TeleClean uses teleproto's portable runtime on Hermes, an Expo native secure-random source, and secure WebSockets to Telegram data centers. The mobile bootstrap preserves Buffer views on Hermes so Telegram's decoder can read UTF-8. Session strings live in SecureStore with device-only keychain accessibility on iOS and backup exclusion on Android. Mobile sign-in creates its own app authorization. Device verification is required to restore a saved session and confirm cleaning. Devices without an enrolled screen lock must set one before continuing. App-switcher masking and screen-capture protection depend on platform support.

After an event, choose whether to revoke the app's Telegram authorization or keep the encrypted session locally. The remember checkbox starts unchecked. A saved preference applies to session handling only and can be reset in Settings. Confirmed revocation signs only this app out. If revocation fails, retry or clear local app data and terminate the authorization in Telegram's **Settings → Devices**. Local removal leaves the authorization active until Telegram revokes it.

## Verification

```powershell
pnpm check
pnpm lint
pnpm test
pnpm diagnose
pnpm bundle
```

Automated cleaning and session tests use mocked Telegram or local storage adapters. Development builds expose **Developer transport check** on the login screen. The probe performs secure randomness, a direct Telegram connection and an in-memory session round-trip without account sign-in or chat changes.

Verified on the Android 17 x86-64 emulator with the TeleClean development APK and Expo Go 58.0.6. The login screen loaded and the probe passed secure randomness, 64-bit ID and Unicode encoding, direct Telegram WebSocket connection, and session serialization. Submitting a deliberately invalid phone number from both the development APK and the standalone EAS preview APK displayed Telegram's rejection. Android and iOS Metro bundles were generated. Running an iOS Simulator build requires macOS. Full Telegram sign-in, revocation, and cleaning still require an authorized test account.

An x86-64 Android development APK was built on Windows with JDK 21, Android SDK and Build Tools 37, NDK 27.1.12297006, and CMake 3.22.1. The local verification build is in `.expo/artifacts/TeleClean-android-debug.apk` and uses Metro. On Android 17, the development launcher may ask for nearby-device access to connect to the local Metro server.
