import { useState } from "react";
import { Redirect } from "expo-router";
import { telegramConfiguration } from "../src/telegram/configuration";
import { verifyLocalRuntime, verifyTelegramTransport } from "../src/telegram/probe";
import { Action, Copy, Page } from "../src/ui/components";

export default function TransportCheck()
{
    const [status, setStatus] = useState("Ready");
    const [running, setRunning] = useState(false);
    if (!__DEV__)
        return <Redirect href="/" />;

    async function check()
    {
        setRunning(true);
        setStatus("Checking the native runtime…");
        try
        {
            verifyLocalRuntime();
            if (!telegramConfiguration())
            {
                setStatus("Secure randomness and binary encoding passed. Configure Telegram API credentials to check the connection.");
                return;
            }
            setStatus("Native checks passed. Connecting to Telegram…");
            try
            {
                await verifyTelegramTransport();
                setStatus("Secure randomness, binary encoding, and Telegram connection and session round-trip passed.");
            }
            catch
            {
                setStatus("Native checks passed. The Telegram connection or session round-trip failed.");
            }
        }
        catch (error)
        {
            setStatus(error instanceof Error ? error.message : "The native randomness or binary encoding check failed.");
        }
        finally
        {
            setRunning(false);
        }
    }

    return (
        <Page>
            <Copy heading="page">Telegram transport check</Copy>
            <Copy>{status}</Copy>
            <Action label="Run transport check" disabled={running} onPress={() => void check()} />
        </Page>
    );
}
