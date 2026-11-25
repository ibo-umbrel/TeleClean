import { telegramConfiguration } from "../src/telegram/configuration";

if (!telegramConfiguration())
{
    console.error("Set EXPO_PUBLIC_TELEGRAM_API_ID and EXPO_PUBLIC_TELEGRAM_API_HASH in the selected EAS environment.");
    process.exitCode = 1;
}
