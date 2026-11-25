import type { ReactNode } from "react";
import {
    ActivityIndicator, KeyboardAvoidingView, Modal, Platform, Pressable, ScrollView, StyleSheet,
    Text, TextInput, View, useColorScheme, type TextInputProps,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

export function usePalette()
{
    return useColorScheme() === "dark"
        ? { canvas: "#101615", card: "#1b2523", text: "#f1f7f5", secondary: "#b3c5bf", border: "#374743",
            primary: "#92e6bf", onPrimary: "#142d23", danger: "#ffb4ab", onDanger: "#480b06", overlay: "#020806bd" }
        : { canvas: "#f4f7f5", card: "#ffffff", text: "#152b23", secondary: "#4b6259", border: "#becdc6",
            primary: "#185b43", onPrimary: "#ffffff", danger: "#a32620", onDanger: "#ffffff", overlay: "#111c19a0" };
}

export const layout = StyleSheet.create({
    safe: { flex: 1 },
    scroll: { paddingHorizontal: 22, paddingTop: 22, paddingBottom: 32, gap: 16, flexGrow: 1 },
    stack: { gap: 12 },
    row: { flexDirection: "row", alignItems: "center", gap: 12, flexWrap: "wrap" },
    split: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", gap: 12, flexWrap: "wrap" },
    flex: { flex: 1 },
    card: { borderWidth: 1, borderRadius: 20, padding: 16, gap: 10 },
    headline: { fontSize: 34, fontWeight: "700", letterSpacing: -0.7 },
    heading: { fontSize: 21, fontWeight: "700" },
    body: { fontSize: 16, lineHeight: 23 },
    button: { minHeight: 50, borderRadius: 14, borderWidth: 1, paddingHorizontal: 16, paddingVertical: 10,
        alignItems: "center", justifyContent: "center" },
    buttonText: { fontSize: 16, fontWeight: "700", textAlign: "center" },
    input: { minHeight: 52, borderRadius: 14, borderWidth: 1, paddingHorizontal: 15, paddingVertical: 10, fontSize: 17 },
    backdrop: { flex: 1, justifyContent: "center", padding: 18 },
    sheet: { borderRadius: 24, padding: 20, gap: 14 },
});

export function Copy({ children, tone = "normal", heading }: {
    children: ReactNode; tone?: "normal" | "muted" | "error"; heading?: "page" | "section";
})
{
    const palette = usePalette();
    const color = tone === "error" ? palette.danger : tone === "muted" ? palette.secondary : palette.text;
    return (
        <Text
            accessibilityRole={heading ? "header" : undefined}
            accessibilityLiveRegion={tone === "error" ? "polite" : undefined}
            style={[heading === "page" ? layout.headline : heading ? layout.heading : layout.body, { color }]}
        >
            {children}
        </Text>
    );
}

export function Action({ label, onPress, disabled, variant = "primary" }: {
    label: string; onPress: () => void; disabled?: boolean; variant?: "primary" | "secondary" | "danger";
})
{
    const palette = usePalette();
    const backgroundColor = variant === "primary" ? palette.primary : variant === "danger" ? palette.danger : palette.card;
    const color = variant === "primary" ? palette.onPrimary : variant === "danger" ? palette.onDanger : palette.text;
    return (
        <Pressable
            accessibilityRole="button" accessibilityState={{ disabled: !!disabled }}
            disabled={disabled} onPress={onPress}
            style={({ pressed }) => [layout.button, { backgroundColor, borderColor: variant === "secondary"
                ? palette.border : backgroundColor, opacity: disabled ? 0.45 : pressed ? 0.75 : 1 }]}
        >
            <Text style={[layout.buttonText, { color }]}>{label}</Text>
        </Pressable>
    );
}

export function Field({ label, ...props }: TextInputProps & { label: string })
{
    const palette = usePalette();
    return (
        <View style={{ gap: 6 }}>
            <Copy>{label}</Copy>
            <TextInput
                {...props} accessibilityLabel={label} placeholderTextColor={palette.secondary}
                style={[layout.input, { color: palette.text, backgroundColor: palette.card, borderColor: palette.border }]}
            />
        </View>
    );
}

export function Card({ children }: { children: ReactNode })
{
    const palette = usePalette();
    return <View style={[layout.card, { backgroundColor: palette.card, borderColor: palette.border }]}>{children}</View>;
}

export function Page({ children }: { children: ReactNode })
{
    const palette = usePalette();
    return (
        <SafeAreaView style={[layout.safe, { backgroundColor: palette.canvas }]}>
            <KeyboardAvoidingView style={layout.safe} behavior={Platform.OS === "ios" ? "padding" : undefined}>
                <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={layout.scroll}>
                    {children}
                </ScrollView>
            </KeyboardAvoidingView>
        </SafeAreaView>
    );
}

export function Spinner({ label }: { label: string })
{
    const palette = usePalette();
    return (
        <View style={layout.row} accessibilityLiveRegion="polite" accessibilityState={{ busy: true }}>
            <ActivityIndicator color={palette.primary} />
            <Copy tone="muted">{label}</Copy>
        </View>
    );
}

export function DialogPanel({ title, children, close }: {
    title: string; children: ReactNode; close: () => void;
})
{
    const palette = usePalette();
    return (
        <Modal visible transparent animationType="fade" onRequestClose={close}>
            <SafeAreaView style={[layout.backdrop, { backgroundColor: palette.overlay }]}>
                <ScrollView bounces={false} keyboardShouldPersistTaps="handled" contentContainerStyle={{ flexGrow: 1, justifyContent: "center" }}>
                    <View accessibilityViewIsModal style={[layout.sheet, { backgroundColor: palette.card }]}>
                        <Copy heading="section">{title}</Copy>
                        {children}
                    </View>
                </ScrollView>
            </SafeAreaView>
        </Modal>
    );
}
