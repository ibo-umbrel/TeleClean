import { Api, extensions, helpers } from "teleproto";
import { StringSession } from "teleproto/sessions";
import { createTelegramClient } from "./client";

export function verifyLocalRuntime()
{
    const random = helpers.generateRandomBytes(32);
    if (random.length !== 32 || random.equals(helpers.generateRandomBytes(32)))
        throw new Error("Secure random bytes are unavailable.");

    const peer = new Api.ChatForbidden({ id: helpers.returnBigInt("9007199254740997"), title: "TeleClean • テスト" });
    const decoded: unknown = new extensions.BinaryReader(peer.getBytes()).tgReadObject();
    if (!(decoded instanceof Api.ChatForbidden))
        throw new Error("Telegram’s binary constructor could not round-trip.");
    if (!decoded.id.equals(peer.id))
        throw new Error("Telegram’s 64-bit peer ID could not round-trip.");
    if (decoded.title !== peer.title)
        throw new Error(`Telegram’s Unicode fixture could not round-trip. Decoded: ${JSON.stringify(decoded.title)}.`);
}

export async function verifyTelegramTransport()
{
    const { client, session } = createTelegramClient();
    try
    {
        await client.connect();
        const saved = session.save();
        const restored = new StringSession(saved);
        await restored.load();
        if (!saved || restored.save() !== saved)
            throw new Error("Telegram session round-trip failed.");
    }
    finally
    {
        await client.destroy();
    }
}
