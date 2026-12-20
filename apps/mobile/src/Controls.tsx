import { useContext, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { ArrowLeft, Maximize, Minimize, Minus, Moon, Plus, Sun } from "lucide-react-native";
import { languages, type LanguagePair } from "@angel/protocol";
import type { Mode } from "./Captions";
import { Action, font, night, Spanish, Theme, ui } from "./ui";

export type Actions = { leave: () => void; toggleTheme: () => void };

export function Reader({
  info,
  children,
  status,
  right,
  footer,
  leave,
  toggleTheme,
}: Actions & {
  info: LanguagePair & { title: string };
  children: (mode: Mode, size: number) => React.ReactNode;
  status: React.ReactNode;
  right?: React.ReactNode;
  footer?: React.ReactNode;
}) {
  const theme = useContext(Theme);
  const es = useContext(Spanish);
  const [size, setSize] = useState(26);
  const [mode, setMode] = useState<Mode>(info.target);
  const [focus, setFocus] = useState(false);
  const dark = theme === night;
  const choices: Mode[] = [info.source, info.target, "both"];
  return (
    <View style={styles.reader}>
      {!focus && (
        <>
          <View style={[ui.row, styles.header]}>
            <Action icon={ArrowLeft} label={es ? "Volver al inicio" : "Back home"} onPress={leave} />
            <Text accessibilityRole="header" numberOfLines={2} style={[styles.title, { color: theme.ink }]}>
              {info.title}
            </Text>
            {right ?? <View style={{ width: 46 }} />}
          </View>
          <View style={[ui.row, styles.segment, { backgroundColor: theme.tint }]}>
            {choices.map((option) => {
              const active = option === mode;
              return (
                <Pressable
                  key={option}
                  accessibilityRole="button"
                  accessibilityState={{ selected: active }}
                  style={({ pressed }) => [
                    styles.tab,
                    active && { backgroundColor: theme.ink },
                    pressed && ui.pressed,
                  ]}
                  onPress={() => setMode(option)}
                >
                  <Text
                    numberOfLines={1}
                    adjustsFontSizeToFit
                    style={[styles.label, { color: active ? theme.page : theme.muted }]}
                  >
                    {option === "both" ? (es ? "Ambos" : "Both") : languages[option]}
                  </Text>
                </Pressable>
              );
            })}
          </View>
        </>
      )}
      {status}
      {children(mode, size)}
      <View style={[ui.row, styles.tools, { borderColor: theme.rule }]}>
        <Action
          icon={dark ? Sun : Moon}
          label={dark ? (es ? "Modo claro" : "Light mode") : es ? "Modo oscuro" : "Dark mode"}
          onPress={toggleTheme}
        />
        <View style={[ui.row, styles.scale, { backgroundColor: theme.tint }]}>
          <Action
            icon={Minus}
            label={es ? "Reducir texto" : "Smaller text"}
            disabled={size <= 18}
            onPress={() => setSize(size - 4)}
          />
          <Text style={[styles.scaleText, { color: theme.ink }]}>Aa</Text>
          <Action
            icon={Plus}
            label={es ? "Ampliar texto" : "Larger text"}
            disabled={size >= 42}
            onPress={() => setSize(size + 4)}
          />
        </View>
        <Action
          icon={focus ? Minimize : Maximize}
          label={
            focus ? (es ? "Mostrar controles" : "Show controls") : es ? "Pantalla completa" : "Full screen"
          }
          onPress={() => setFocus(!focus)}
        />
      </View>
      {!focus && footer}
    </View>
  );
}

const styles = StyleSheet.create({
  reader: { flex: 1, width: "100%", maxWidth: 840, alignSelf: "center" },
  header: { paddingHorizontal: 10, paddingTop: 6, gap: 5 },
  title: {
    flex: 1,
    fontFamily: font.title,
    fontSize: 23,
    lineHeight: 28,
    textAlign: "center",
    paddingTop: 6,
    letterSpacing: -0.5,
  },
  segment: { borderRadius: 30, marginHorizontal: 18, marginTop: 12, padding: 4 },
  tab: {
    flex: 1,
    minHeight: 44,
    paddingHorizontal: 6,
    paddingVertical: 7,
    borderRadius: 26,
    alignItems: "center",
    justifyContent: "center",
  },
  label: { fontSize: 15, fontFamily: font.strong },
  tools: { justifyContent: "space-between", borderTopWidth: 1, paddingHorizontal: 18, paddingVertical: 9 },
  scale: { gap: 6, borderRadius: 24 },
  scaleText: { fontSize: 18, fontFamily: font.strong },
});
