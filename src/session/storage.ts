import type { Recovery } from "../cleaning/event";

export type Preference = "ask" | "revoke" | "keep";
export type SessionChoice = Exclude<Preference, "ask">;
export const defaultRememberChoice = false;

export interface SecureValues
{
    get(key: string): Promise<string | null>;
    put(key: string, value: string): Promise<void>;
    remove(key: string): Promise<void>;
}

export class SessionStorage
{
    constructor(private readonly secureValues: SecureValues)
    {
    }

    async hasSession()
    {
        return await this.secureValues.get("teleclean.retained") === "yes";
    }

    readSession()
    {
        return this.secureValues.get("teleclean.authorization");
    }

    async saveSession(serialized: string)
    {
        if (!serialized || serialized.length > 2048)
            throw new Error("The Telegram authorization cannot be stored securely.");
        await this.secureValues.put("teleclean.retained", "yes");
        await this.secureValues.put("teleclean.authorization", serialized);
    }

    async forgetSession()
    {
        await this.secureValues.remove("teleclean.authorization");
        await this.secureValues.remove("teleclean.retained");
        await this.clearRecovery();
    }

    async preference(): Promise<Preference>
    {
        const value = await this.secureValues.get("teleclean.preference");
        return value === "keep" || value === "revoke" ? value : "ask";
    }

    async remember(choice: SessionChoice, remembered: boolean)
    {
        if (remembered)
            await this.secureValues.put("teleclean.preference", choice);
    }

    resetPreference()
    {
        return this.secureValues.remove("teleclean.preference");
    }

    saveRecovery(record: Recovery)
    {
        return this.secureValues.put("teleclean.recovery", JSON.stringify(record));
    }

    async recovery(accountId: string): Promise<Recovery | undefined>
    {
        const value = await this.secureValues.get("teleclean.recovery");
        if (!value)
            return undefined;
        const record = JSON.parse(value) as Recovery;
        return record.accountId === accountId ? record : undefined;
    }

    clearRecovery()
    {
        return this.secureValues.remove("teleclean.recovery");
    }
}
