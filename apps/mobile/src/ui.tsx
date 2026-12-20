import { createContext, useContext, type ReactNode } from "react";
import { Pressable, StyleSheet, Text, View, type StyleProp, type ViewStyle } from "react-native";
import { ArrowLeft, type LucideIcon } from "lucide-react-native";

export const paper = {
  page: "#FFFCF6",
  ink: "#192F49",
  muted: "#55677A",
  accent: "#285B8B",
  rule: "#DCDDD7",
  tint: "#EFEEE8",
  green: "#19674B",
  alert: "#973A2D",
  gold: "#BC8437",
};
export const night = {
  page: "#101D2B",
  ink: "#FAF6EC",
  muted: "#B2C3D3",
  accent: "#A8D4FF",
  rule: "#354556",
  tint: "#223345",
  green: "#8EE2BD",
  alert: "#FFAC9E",
  gold: "#ECC17F",
};
export const Theme = createContext(paper);
export const Spanish = createContext(false);
export const font = { text: "DM", strong: "DMSemi", title: "Newsreader" };

export function Button({
  label,
  onPress,
  icon: Icon,
  primary,
  disabled,
  style,
}: {
  label: string;
  onPress: () => void;
  icon?: LucideIcon;
  primary?: boolean;
  disabled?: boolean;
  style?: StyleProp<ViewStyle>;
}) {
  const theme = useContext(Theme);
  const color = primary ? theme.page : theme.ink;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      disabled={disabled}
      style={({ pressed }) => [
        ui.button,
        {
          backgroundColor: primary ? theme.ink : "transparent",
          borderColor: primary ? theme.ink : theme.rule,
        },
        style,
        (pressed || disabled) && ui.pressed,
      ]}
    >
      {!primary && Icon && <Icon color={color} size={21} />}
      <Text style={{ fontFamily: font.strong, color, fontSize: 17 }}>{label}</Text>
      {primary && Icon && <Icon color={color} size={21} />}
    </Pressable>
  );
}

export function Action({
  label,
  icon: Icon,
  onPress,
  disabled,
  color,
}: {
  label: string;
  icon: LucideIcon;
  onPress: () => void;
  disabled?: boolean;
  color?: string;
}) {
  const theme = useContext(Theme);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      disabled={disabled}
      style={({ pressed }) => [
        ui.action,
        pressed && { backgroundColor: theme.tint },
        disabled && { opacity: 0.35 },
      ]}
    >
      <Icon color={color ?? theme.ink} size={22} strokeWidth={1.9} />
    </Pressable>
  );
}

export function Notice({
  title,
  detail,
  leave,
  children,
}: {
  title: string;
  detail?: string;
  leave: () => void;
  children?: ReactNode;
}) {
  const theme = useContext(Theme);
  const es = useContext(Spanish);
  return (
    <View style={ui.notice}>
      <Text accessibilityRole="header" style={[ui.title, { color: theme.ink }]}>
        {title}
      </Text>
      {detail && <Text style={[ui.detail, { color: theme.muted }]}>{detail}</Text>}
      {children}
      <Button label={es ? "Volver al inicio" : "Back home"} onPress={leave} icon={ArrowLeft} />
    </View>
  );
}

export const ui = StyleSheet.create({
  flex: { flex: 1 },
  row: { flexDirection: "row", alignItems: "center" },
  pressed: { opacity: 0.65 },
  title: { fontFamily: font.title, fontSize: 36, color: paper.ink, textAlign: "center", letterSpacing: -1 },
  detail: { fontFamily: font.text, fontSize: 16, lineHeight: 23, color: paper.muted, textAlign: "center" },
  button: {
    minHeight: 56,
    paddingVertical: 12,
    paddingHorizontal: 21,
    borderWidth: 1.25,
    borderRadius: 32,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 10,
  },
  action: { width: 46, height: 46, alignItems: "center", justifyContent: "center", borderRadius: 23 },
  notice: {
    flex: 1,
    alignSelf: "center",
    width: "100%",
    maxWidth: 480,
    justifyContent: "center",
    gap: 18,
    padding: 28,
  },
});
