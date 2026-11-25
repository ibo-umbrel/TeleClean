import { useEffect, useState } from "react";
import { FlatList, Platform, Pressable, View } from "react-native";
import { Link } from "expo-router";
import * as ScreenCapture from "expo-screen-capture";
import { SafeAreaView } from "react-native-safe-area-context";
import { actionLabels, categories, categoryOf, type Chat, type Counts } from "../src/cleaning/event";
import { telegramConfiguration } from "../src/telegram/configuration";
import { telegramSignInError } from "../src/telegram/session";
import { useTeleClean } from "../src/use-teleclean";
import { Action, Card, Copy, DialogPanel, Field, layout, Page, Spinner, usePalette } from "../src/ui/components";

type Controller = ReturnType<typeof useTeleClean>;

const preferenceLabels = {
    ask: "Ask every time",
    revoke: "Always revoke after a cleaning event",
    keep: "Always keep on this device",
} as const;

function CountsView({ counts, running }: { counts: Counts; running?: boolean })
{
    return (
        <Card>
            {Object.entries(counts).map(([label, total]) => (
                <View key={label} style={layout.split}>
                    <Copy>{running && label === "not attempted" ? "Pending" : label.charAt(0).toUpperCase() + label.slice(1)}</Copy>
                    <Copy heading="section">{total}</Copy>
                </View>
            ))}
        </Card>
    );
}

function CategoryCounts({ chats }: { chats: readonly Chat[] })
{
    return (
        <View style={layout.stack}>
            {categories.map((category) =>
            {
                const count = chats.filter((item) => categoryOf(item) === category).length;
                return count > 0 ? <Copy key={category}>{actionLabels[category]} · {count}</Copy> : null;
            })}
        </View>
    );
}

function Login({ app }: { app: Controller })
{
    const [phone, setPhone] = useState("");
    const [secret, setSecret] = useState("");
    const [resending, setResending] = useState(false);
    const [now, setNow] = useState(Date.now);
    const challenge = app.challenge;
    const resendAt = challenge?.resendAt;
    useEffect(() =>
    {
        if (!resendAt) return;
        const timer = setInterval(() => setNow(Date.now()), 1000);
        return () => clearInterval(timer);
    }, [resendAt]);

    const email = challenge?.kind === "email address";
    const resendIn = resendAt ? Math.max(0, Math.ceil((resendAt - now) / 1000)) : 0;
    const setup = telegramConfiguration();
    const validAnswer = email ? /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(secret.trim())
        : !!secret && (!challenge?.length || secret.trim().length === challenge.length);

    async function resend()
    {
        if (!challenge?.resend || resending || resendIn) return;
        setResending(true);
        try
        {
            const next = await challenge.resend();
            app.setChallenge((current) => current === challenge ? next : current);
            setSecret("");
            app.setMessage("Telegram sent a new code.");
        }
        catch (error)
        {
            app.setMessage(telegramSignInError(error, "Telegram could not resend the code. Try again later."));
        }
        finally
        {
            setResending(false);
        }
    }

    return (
        <Page>
            <Copy heading="page">TeleClean</Copy>
            <Copy tone="muted">Sign in to Telegram to review conversations and clean up the chats you select.</Copy>
            {app.message ? <Copy tone="error">{app.message}</Copy> : null}
            {setup ? null : <Card><Copy>This build needs a Telegram API ID and hash.</Copy></Card>}
            {challenge ? (
                <>
                    <Card>
                        <Copy heading="section">Telegram verification</Copy>
                        <Copy>{challenge.description}</Copy>
                        <Field
                            label={challenge.kind === "password" ? "Two-step verification password"
                                : email ? "Email address" : "Verification code"}
                            value={secret} onChangeText={setSecret} secureTextEntry={!email}
                            autoCapitalize="none" autoCorrect={false} keyboardType={email ? "email-address" : "default"}
                            editable={!resending}
                        />
                    </Card>
                    <Action label="Verify" disabled={!validAnswer || resending} onPress={() =>
                    {
                        app.answer(challenge.kind === "password" ? secret : secret.trim());
                        setSecret("");
                    }} />
                    {challenge.resend ? <Action label={resending ? "Resending…" : resendIn ? `Resend in ${resendIn}s` : "Resend code"}
                        variant="secondary" disabled={resending || resendIn > 0} onPress={() => void resend()} /> : null}
                </>
            ) : (
                <>
                    <Field label="Phone number with country code" value={phone} onChangeText={setPhone}
                        autoComplete="tel" keyboardType="phone-pad" placeholder="+998…" editable={!app.busy} />
                    {app.busy ? <Spinner label="Waiting for Telegram…" /> : null}
                    <Action label="Continue" disabled={!setup || app.busy || !phone.trim()} onPress={() => void app.login(phone.replace(/[\s()-]/g, ""))} />
                </>
            )}
            {app.busy ? <Action label="Cancel sign-in" variant="secondary" onPress={() =>
            {
                app.cancelSignIn();
                setSecret("");
            }} /> : null}
            {__DEV__ && !app.busy ? <Link href="/transport-check"><Copy tone="muted">Developer transport check</Copy></Link> : null}
        </Page>
    );
}

function Review({ app }: { app: Controller })
{
    const palette = usePalette();
    const chats = app.event?.matches ?? [];
    const selection = app.event?.selected ?? [];
    return (
        <SafeAreaView style={[layout.safe, { backgroundColor: palette.canvas }]}>
            <FlatList
                data={chats} extraData={app.removed} keyExtractor={(chat) => chat.key}
                contentContainerStyle={layout.scroll} ItemSeparatorComponent={() => <View style={{ height: 12 }} />}
                ListHeaderComponent={
                    <View style={[layout.stack, { marginBottom: 14 }]}>
                        <Copy heading="page">Review matches</Copy>
                        <Copy>{selection.length} selected · {chats.length} matches</Copy>
                        <CategoryCounts chats={selection} />
                        {app.message ? <Copy tone="error">{app.message}</Copy> : null}
                    </View>
                }
                ListEmptyComponent={<Copy tone="muted">No eligible chats matched this search. Edit the keyword or category to try again.</Copy>}
                renderItem={({ item }) =>
                {
                    const removed = app.removed.has(item.key);
                    return (
                        <Card>
                            <Copy heading="section">{item.title}</Copy>
                            <Copy tone="muted">
                                {categoryOf(item)}{item.usernames[0] ? ` · @${item.usernames[0]}` : ""}
                            </Copy>
                            <Copy>{removed ? "Removed from this event" : actionLabels[categoryOf(item)]}</Copy>
                            <Action label={removed ? `Restore ${item.title}` : `Remove ${item.title}`} variant="secondary"
                                disabled={app.busy} onPress={() => app.toggle(item.key)} />
                        </Card>
                    );
                }}
                ListFooterComponent={
                    <View style={[layout.stack, { marginTop: 16 }]}>
                        <Action label={`Confirm selection (${selection.length})`} disabled={!selection.length || app.busy} onPress={app.confirm} />
                        <Action label="Edit filter" variant="secondary" disabled={app.busy} onPress={() =>
                        {
                            app.resetEvent();
                            app.setScreen("configure");
                        }} />
                        <Action label="Cancel event" variant="secondary" disabled={app.busy} onPress={() => app.setDialog("discard")} />
                    </View>
                }
            />
        </SafeAreaView>
    );
}

function FlowDialog({ app }: { app: Controller })
{
    const palette = usePalette();
    const close = () => app.setDialog(undefined);
    if (!app.dialog || !app.active)
        return null;
    const error = app.message ? <Copy tone="error">{app.message}</Copy> : null;
    switch (app.dialog)
    {
        case "confirm":
            return (
                <DialogPanel title={`Clean ${app.confirmed.length} selected chats?`} close={app.cancelConfirmation}>
                    <Copy>Signed in as {app.account?.name}.</Copy>
                    <CategoryCounts chats={app.confirmed} />
                    <Copy tone="muted">Private groups and channels may require a new invite to rejoin. Personal history will be deleted for your account.</Copy>
                    <Action label="Clean selected chats" variant="danger" disabled={app.busy} onPress={() => void app.execute()} />
                    <Action label="Cancel" variant="secondary" onPress={app.cancelConfirmation} />
                </DialogPanel>
            );
        case "choice":
            return (
                <DialogPanel title="What should happen to your session?" close={close}>
                    <Copy>Revoking signs this app out. Keeping stores the encrypted session on this device for the next cleaning event.</Copy>
                    <Pressable
                        accessibilityRole="checkbox" accessibilityLabel="don't ask again — remember my choice"
                        accessibilityState={{ checked: app.remembered }}
                        onPress={() => app.setRemembered(!app.remembered)}
                        style={[layout.row, { minHeight: 52, borderWidth: 1, padding: 10, borderRadius: 12, borderColor: palette.border }]}
                    >
                        <Copy heading="section">{app.remembered ? "☑" : "□"}</Copy>
                        <View style={layout.flex}><Copy>don&apos;t ask again — remember my choice</Copy></View>
                    </Pressable>
                    <Action label="Revoke Telegram session" variant="danger" disabled={app.busy} onPress={() => void app.choose("revoke")} />
                    <Action label="Keep session on this device" variant="secondary" disabled={app.busy} onPress={() => void app.choose("keep")} />
                    <Action label="Decide later" variant="secondary" disabled={app.busy} onPress={close} />
                </DialogPanel>
            );
        case "discard":
            return (
                <DialogPanel title="Discard this review?" close={close}>
                    <Copy>Your selected chats will be cleared from this event.</Copy>
                    <Action label="Discard review" variant="danger" onPress={() =>
                    {
                        app.resetEvent();
                        close();
                        app.setScreen("home");
                    }} />
                    <Action label="Keep reviewing" variant="secondary" onPress={close} />
                </DialogPanel>
            );
        case "revoke":
            return (
                <DialogPanel title="Revoke this Telegram session?" close={close}>
                    <Copy>This signs TeleClean out. Your other Telegram sessions stay active.</Copy>
                    {error}
                    <Action label="Revoke and sign out" variant="danger" disabled={app.busy} onPress={() => void app.choose("revoke", false)} />
                    <Action label="Cancel" variant="secondary" disabled={app.busy} onPress={close} />
                </DialogPanel>
            );
        case "revoke-failure":
            return (
                <DialogPanel title="Session removal needs attention" close={close}>
                    {error}
                    <Copy>Removing local data can leave the Telegram authorization active. In Telegram, open Settings, then Devices, and terminate this app&apos;s session if it is still listed.</Copy>
                    <Action label="Retry revocation" disabled={app.busy} onPress={() => void app.choose("revoke")} />
                    <Action label="Remove from this device only" variant="danger" disabled={app.busy} onPress={() => app.setDialog("erase")} />
                    <Action label="Close" variant="secondary" disabled={app.busy} onPress={close} />
                </DialogPanel>
            );
        case "erase":
            return (
                <DialogPanel title="Clear local app data?" close={close}>
                    <Copy>This clears the saved session and preference on this device. The authorization can remain active in Telegram Settings under Devices.</Copy>
                    {error}
                    <Action label="Clear data on this device" variant="danger" disabled={app.busy} onPress={() => void app.erase()} />
                    <Action label="Cancel" variant="secondary" disabled={app.busy} onPress={close} />
                </DialogPanel>
            );
        case "storage":
            return (
                <DialogPanel title="Secure storage needs attention" close={close}>
                    {error}
                    <Action label="Retry keeping session" disabled={app.busy} onPress={() => void app.choose("keep")} />
                    <Action label="Revoke Telegram session" variant="danger" disabled={app.busy} onPress={() => void app.choose("revoke", false)} />
                </DialogPanel>
            );
    }
}

export default function TeleClean()
{
    const app = useTeleClean();
    const palette = usePalette();
    useEffect(() =>
    {
        void ScreenCapture.preventScreenCaptureAsync("teleclean").catch(() => {});
        if (Platform.OS === "ios")
            void ScreenCapture.enableAppSwitcherProtectionAsync().catch(() => {});
        return () =>
        {
            void ScreenCapture.allowScreenCaptureAsync("teleclean").catch(() => {});
            if (Platform.OS === "ios")
                void ScreenCapture.disableAppSwitcherProtectionAsync().catch(() => {});
        };
    }, []);

    const error = app.message ? <Copy tone="error">{app.message}</Copy> : null;
    const home = () => app.setScreen("home");
    let content;
    switch (app.screen)
    {
        case "boot":
            content = <Page><Copy heading="page">TeleClean</Copy>{error ?? <Spinner label="Checking local session…" />}
                {error ? <Action label="Retry" onPress={() => void app.initialize()} /> : null}</Page>;
            break;
        case "unlock":
            content = <Page><Copy heading="page">Unlock TeleClean</Copy><Copy tone="muted">Verify your device to use the Telegram session saved here.</Copy>{error}
                <Action label="Unlock session" disabled={app.busy} onPress={() => void app.unlock()} />
                <Action label="Clear local app data" variant="secondary" disabled={app.busy} onPress={() => app.setDialog("erase")} /></Page>;
            break;
        case "login":
            content = <Login app={app} />;
            break;
        case "home":
            content = <Page><Copy heading="page">TeleClean</Copy>{error}
                <Card><Copy tone="muted">Telegram account</Copy><Copy heading="section">{app.account?.name}</Copy>
                    <Copy tone="muted">{preferenceLabels[app.preference]}</Copy></Card>
                <Action label="Start cleaning" disabled={app.busy || !!app.dialog} onPress={() => void app.startCleaning()} />
                <Action label="Settings" variant="secondary" disabled={app.busy} onPress={() => app.setScreen("settings")} /></Page>;
            break;
        case "settings":
            content = <Page><Copy heading="page">Settings</Copy>{error}
                <Card><Copy heading="section">{app.account?.name}</Copy><Copy tone="muted">Telegram session on this device</Copy></Card>
                <Card><Copy heading="section">After cleaning</Copy><Copy>{preferenceLabels[app.preference]}</Copy>
                    <Action label="Reset to ask every time" variant="secondary" disabled={app.busy || app.preference === "ask"}
                        onPress={() => void app.resetPreference()} /></Card>
                <Card><Copy heading="section">Privacy</Copy><Copy>TeleClean connects directly to Telegram. The authorization is stored in encrypted device storage. Chat review data stays in memory.</Copy></Card>
                <Action label="Revoke session and sign out" variant="danger" disabled={app.busy} onPress={() => app.setDialog("revoke")} />
                <Action label="Clear local app data" variant="secondary" disabled={app.busy} onPress={() => app.setDialog("erase")} />
                <Action label="Back" variant="secondary" disabled={app.busy} onPress={home} /></Page>;
            break;
        case "configure":
            content = <Page><Copy heading="page">Find chats</Copy>
                <Copy tone="muted">Search Telegram names and public usernames. Chats you own and chats with unverified ownership are excluded.</Copy>{error}
                <Field label="Keyword or phrase" value={app.keyword} onChangeText={app.setKeyword} returnKeyType="search"
                    onSubmitEditing={() => void app.discover()} />
                <Card><Copy heading="section">Category</Copy>
                    {([...categories, "all"] as const).map((option) => (
                        <Pressable key={option} accessibilityRole="radio" accessibilityState={{ checked: app.category === option }}
                            accessibilityLabel={option} onPress={() => app.setCategory(option)}
                            style={[layout.row, { minHeight: 48, paddingHorizontal: 10, borderRadius: 10,
                                borderWidth: 1, borderColor: app.category === option ? palette.primary : palette.border }]}>
                            <Copy>{app.category === option ? "◉" : "○"}</Copy><Copy>{option.charAt(0).toUpperCase() + option.slice(1)}</Copy>
                        </Pressable>
                    ))}
                </Card>
                <Action label="Find chats" disabled={app.busy || !app.keyword.trim()} onPress={() => void app.discover()} />
                <Action label="Cancel event" variant="secondary" disabled={app.busy} onPress={home} /></Page>;
            break;
        case "discovering":
            content = <Page><Copy heading="page">Finding chats</Copy><Spinner label="Loading Telegram dialogs, including archived chats…" />
                <Action label="Cancel search" variant="secondary" onPress={app.cancelScan} /></Page>;
            break;
        case "review":
            content = <Review app={app} />;
            break;
        case "running":
            content = <Page><Copy heading="page">Cleaning chats</Copy>
                <Spinner label={app.current ? `${actionLabels[categoryOf(app.current)]} · ${app.current.title}` : "Checking Telegram…"} />
                <CountsView counts={app.progress} running />
                <Copy tone="muted">{app.message || "Stopping waits for the current request. Completed actions cannot be undone."}</Copy>
                <Action label="Stop cleaning" variant="danger" disabled={!!app.message} onPress={app.stop} /></Page>;
            break;
        case "results":
            content = <Page><Copy heading="page">Cleaning results</Copy><Copy heading="section">Event {app.summary?.state}</Copy>{error}
                {app.summary ? <CountsView counts={app.summary.counts} /> : null}
                {app.summary?.detail ? <Copy tone="error">{app.summary.detail}</Copy> : null}
                {app.summary?.state === "interrupted" ? <Copy>Review and confirm a new search before taking any further action.</Copy> : null}
                {app.summary?.results.filter(({ outcome }) => outcome.detail).map(({ chat, outcome }) => (
                    <Card key={chat.key}><Copy heading="section">{chat.title}</Copy><Copy>{outcome.detail}</Copy></Card>
                ))}
                {app.sessionHandled
                    ? <Action label="Done" disabled={app.busy} onPress={app.finishResults} />
                    : <Action label="Choose what to do with the session" disabled={app.busy} onPress={() => app.setDialog("choice")} />}</Page>;
            break;
    }

    return (
        <View style={[layout.safe, { backgroundColor: palette.canvas }]}>
            {app.active ? content : <View style={layout.safe} />}
            <FlowDialog app={app} />
        </View>
    );
}
