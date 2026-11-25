import * as LocalAuthentication from "expo-local-authentication";
import * as SecureStore from "expo-secure-store";
import { SessionStorage } from "../session/storage";

const options = { keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY };

export const sessionStorage = new SessionStorage({
    get: (key) => SecureStore.getItemAsync(key, options),
    put: (key, value) => SecureStore.setItemAsync(key, value, options),
    remove: (key) => SecureStore.deleteItemAsync(key, options),
});

export async function verifyDevice(promptMessage: string)
{
    const level = await LocalAuthentication.getEnrolledLevelAsync();
    if (level === LocalAuthentication.SecurityLevel.NONE)
        return "Set a screen lock or enroll biometrics on this device to continue.";

    const result = await LocalAuthentication.authenticateAsync({
        promptMessage,
        fallbackLabel: "Use device passcode",
        cancelLabel: "Cancel",
        disableDeviceFallback: false,
        biometricsSecurityLevel: "strong",
    });
    if (!result.success)
        return result.error === "user_cancel" || result.error === "system_cancel"
            ? "Device verification was cancelled."
            : "Device verification failed. Unlock with your device credentials and try again.";
}
