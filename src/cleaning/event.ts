export const categories = ["groups", "channels", "personal"] as const;
export type Category = typeof categories[number];
export type ChatKind = "basic-group" | "supergroup" | "broadcast" | "user";
export type Ownership = "owned" | "not-owned" | "unknown";

export interface Chat
{
    readonly key: string;
    readonly title: string;
    readonly usernames: readonly string[];
    readonly kind: ChatKind;
    readonly ownership?: Ownership;
}

export const actionLabels: Record<Category, string> = {
    groups: "Leave group",
    channels: "Leave channel",
    personal: "Delete conversation for me",
};

export function categoryOf(chat: Chat): Category
{
    if (chat.kind === "broadcast") return "channels";
    if (chat.kind === "user") return "personal";
    return "groups";
}

export function findChats(chats: Iterable<Chat>, keyword: string, category: Category | "all"): Chat[]
{
    const term = keyword.trim().normalize("NFKC").toLowerCase();
    if (!term)
        throw new Error("Enter a keyword or phrase.");
    const matches = new Map<string, Chat>();
    const excluded = new Set<string>();
    for (const chat of chats)
    {
        if (chat.kind !== "user" && chat.ownership !== "not-owned")
        {
            matches.delete(chat.key);
            excluded.add(chat.key);
            continue;
        }
        if (excluded.has(chat.key))
            continue;
        if (category !== "all" && categoryOf(chat) !== category)
            continue;
        if ([chat.title, ...chat.usernames].some((field) => field.normalize("NFKC").toLowerCase().includes(term)))
            matches.set(chat.key, chat);
    }
    return [...matches.values()];
}

export type Status = "successful" | "failed" | "skipped" | "uncertain" | "not attempted";
export interface Outcome
{
    readonly status: Status;
    readonly detail?: string;
    readonly stop?: "rate-limit" | "authorization" | "connection";
}
export type Counts = Record<Status, number>;
export type SummaryState = "completed" | "partially completed" | "paused" | "stopped" | "failed" | "interrupted";

export interface Result
{
    readonly chat: Chat;
    readonly outcome: Outcome;
}

export interface Summary
{
    readonly state: SummaryState;
    readonly counts: Counts;
    readonly results: readonly Result[];
    readonly detail?: string;
    readonly expired?: boolean;
}

export interface Recovery
{
    readonly accountId: string;
    readonly state: SummaryState | "running";
    readonly counts: Counts;
    readonly inFlight: boolean;
}

export function emptyCounts(total: number): Counts
{
    return { successful: 0, failed: 0, skipped: 0, uncertain: 0, "not attempted": total };
}

export function interruptedSummary(record: Recovery): Summary
{
    const counts = { ...record.counts };
    if (record.inFlight)
    {
        counts.uncertain++;
        counts["not attempted"]--;
    }
    return { state: record.state === "running" ? "interrupted" : record.state, counts, results: [] };
}

export interface CleaningAdapter
{
    accountId(): Promise<string | null>;
    clean(chat: Chat, mayContinue: () => boolean): Promise<Outcome>;
}

export class CleaningEvent
{
    readonly matches: readonly Chat[];
    private readonly removedKeys = new Set<string>();
    private snapshot: readonly Chat[] = [];
    private stopped = false;
    private phase: "reviewing" | "confirming" | "running" | "finished" = "reviewing";

    constructor(readonly account: string, matches: readonly Chat[])
    {
        this.matches = Object.freeze(matches.map((chat) =>
            Object.freeze({ ...chat, usernames: Object.freeze([...chat.usernames]) })));
    }

    get selected()
    {
        return this.matches.filter((chat) => !this.removedKeys.has(chat.key));
    }

    get removed(): ReadonlySet<string>
    {
        return this.removedKeys;
    }

    toggle(key: string)
    {
        if (this.phase !== "reviewing")
            return;
        if (!this.removedKeys.delete(key))
            this.removedKeys.add(key);
    }

    confirm()
    {
        if (this.phase !== "reviewing" || !this.selected.length)
            return undefined;
        this.snapshot = Object.freeze(this.selected);
        this.phase = "confirming";
        return this.snapshot;
    }

    cancelConfirmation()
    {
        if (this.phase === "confirming")
        {
            this.snapshot = [];
            this.phase = "reviewing";
        }
    }

    stop()
    {
        this.stopped = true;
    }

    async run(
        adapter: CleaningAdapter,
        foreground: () => boolean,
        checkpoint: (record: Recovery) => Promise<void>,
        progress: (chat: Chat | undefined, counts: Counts) => void,
        pace: () => Promise<void> = () => new Promise((resolve) => setTimeout(resolve, 1200)),
    ): Promise<Summary | undefined>
    {
        if (this.phase !== "confirming")
            return undefined;
        this.phase = "running";
        const counts = emptyCounts(this.snapshot.length);
        const results: Result[] = [];
        const mayContinue = () => !this.stopped && foreground();
        const record = (state: Recovery["state"], inFlight: boolean) =>
            checkpoint({ accountId: this.account, state, inFlight, counts: { ...counts } });
        let state: SummaryState = "completed";
        let expired = false;

        try
        {
            await record("running", false);
            const verifiedAccount = mayContinue() ? await adapter.accountId() : this.account;
            if (verifiedAccount !== this.account)
            {
                await record("failed", false);
                return {
                    state: "failed", counts, results, expired: verifiedAccount === null,
                    detail: verifiedAccount === null ? "Telegram did not authorize the session."
                        : "The signed-in Telegram account changed. Review a new search before cleaning.",
                };
            }

            for (const [index, chat] of this.snapshot.entries())
            {
                if (!mayContinue())
                    break;
                progress(chat, { ...counts });
                await record("running", true);
                let outcome: Outcome;
                try
                {
                    outcome = mayContinue() ? await adapter.clean(chat, mayContinue) : { status: "not attempted" };
                }
                catch
                {
                    outcome = { status: "uncertain", detail: "Telegram could not confirm the outcome.", stop: "connection" };
                }
                counts["not attempted"]--;
                counts[outcome.status]++;
                results.push({ chat, outcome });
                progress(undefined, { ...counts });
                await record("running", false);
                if (outcome.stop)
                {
                    expired = outcome.stop === "authorization";
                    state = outcome.stop === "rate-limit" ? "paused"
                        : counts.successful ? "partially completed" : "failed";
                    break;
                }
                if (mayContinue() && index < this.snapshot.length - 1)
                    await pace();
            }

            if (state === "completed" && counts["not attempted"])
                state = "stopped";
            if (state === "completed" && counts.skipped + counts.failed + counts.uncertain)
                state = counts.successful ? "partially completed" : "failed";
            await record(state, false);
            return { state, counts, results, expired };
        }
        catch
        {
            state = counts["not attempted"] === this.snapshot.length ? "failed" : "partially completed";
            return { state, counts, results, detail: "TeleClean could not verify the account or save the event status." };
        }
        finally
        {
            this.phase = "finished";
        }
    }
}
