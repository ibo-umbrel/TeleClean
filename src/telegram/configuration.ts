export function telegramConfiguration()
{
    const id = Number(process.env.EXPO_PUBLIC_TELEGRAM_API_ID);
    const hash = process.env.EXPO_PUBLIC_TELEGRAM_API_HASH?.trim();
    return Number.isSafeInteger(id) && id > 0 && hash && /^[a-f0-9]{32}$/i.test(hash)
        ? { id, hash }
        : undefined;
}
