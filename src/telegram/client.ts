import { TelegramClient, WebSocketTransport } from "teleproto";
import { StringSession } from "teleproto/sessions";
import { telegramConfiguration } from "./configuration";

class SecureWebSocketTransport extends WebSocketTransport
{
    override webSocket(url: string, protocols?: string | string[])
    {
        if (!/^wss:\/\/[a-z0-9-]+\.web\.telegram\.org:443\/apiws$/.test(url))
            throw new Error("Telegram must use a secure connection to a Telegram data center.");
        return new WebSocket(url, protocols);
    }
}

export function createTelegramClient(serialized = "")
{
    const configuration = telegramConfiguration();
    if (!configuration)
        throw new Error("This build needs a Telegram API ID and hash.");

    const session = new StringSession(serialized);
    const client = new TelegramClient(session, configuration.id, configuration.hash, {
        transport: new SecureWebSocketTransport(),
        connectionRetries: 1,
        requestRetries: 3,
        timeout: 15,
        floodSleepThreshold: 0,
        autoReconnect: false,
        catchUp: false,
        deviceModel: "TeleClean Mobile",
    });
    client.setLogLevel("none" as Parameters<TelegramClient["setLogLevel"]>[0]);
    return { client, session };
}
