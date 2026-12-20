import { useContext, useState } from "react";
import {
  KeyboardAvoidingView,
  Linking,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
  useWindowDimensions,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Image } from "expo-image";
import { LinearGradient } from "expo-linear-gradient";
import { CameraView, useCameraPermissions } from "expo-camera";
import { ArrowRight, AudioLines, CircleHelp, Globe, Link2, ScanQrCode, X } from "lucide-react-native";
import { parseInvite, type Invite } from "./invite";
import { demo, rehearsal, webOrigin } from "./service";
import { Action, Button, font, paper, Spanish, ui } from "./ui";

type Join = (invite: Invite) => void;

export function Home({ join, toggleLanguage }: { join: Join; toggleLanguage: () => void }) {
  const es = useContext(Spanish);
  const [value, setValue] = useState("");
  const [error, setError] = useState("");
  const [sheet, setSheet] = useState<"help" | "scan">();
  const [busy, setBusy] = useState(false);
  const [focus, setFocus] = useState(false);
  const { height, width } = useWindowDimensions();
  const invite = parseInvite(value, webOrigin);
  function submit() {
    if (invite) join(invite);
    else
      setError(
        es
          ? "Escribe los 8 caracteres o pega el enlace del anfitrión."
          : "Enter all 8 characters or paste the host’s link.",
      );
  }
  async function start() {
    setBusy(true);
    try {
      const session = await rehearsal("start");
      join({ code: session.code, controls: true });
    } catch {
      setBusy(false);
      setError(
        es ? "No se pudo iniciar la demostración." : "Couldn’t start the demo. Check the local server.",
      );
    }
  }
  const scan = es ? "Escanear código QR" : "Scan QR code";
  const help = es ? "Cómo unirte" : "How to join";
  const placeholder = es ? "Código de 8 caracteres o enlace" : "8-character code or link";
  return (
    <KeyboardAvoidingView behavior={Platform.OS === "ios" ? "padding" : undefined} style={ui.flex}>
      <ScrollView
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        contentContainerStyle={styles.container}
      >
        <View style={[ui.row, styles.header]}>
          <Image source={require("../../web/public/moroni.webp")} style={styles.mark} />
          <Text numberOfLines={1} adjustsFontSizeToFit style={styles.brand}>
            Recording Angel
          </Text>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={es ? "English" : "Español"}
            onPress={toggleLanguage}
            style={({ pressed }) => [ui.row, styles.locale, pressed && ui.pressed]}
          >
            <Globe color={paper.ink} size={17} />
            <Text style={styles.language}>{es ? "ES" : "EN"}</Text>
          </Pressable>
        </View>
        <View style={{ height: Math.min(360, width * 0.7, Math.max(150, height * 0.33)) }}>
          <Image
            source={require("../../web/public/meeting.webp")}
            contentPosition="right center"
            style={StyleSheet.absoluteFill}
          />
          <LinearGradient
            colors={[paper.page, "#FFFCF600", "#FFFCF600", paper.page]}
            locations={[0, 0.24, 0.74, 1]}
            style={StyleSheet.absoluteFill}
          />
        </View>
        <View style={styles.form}>
          <Text accessibilityRole="header" style={[ui.title, styles.heading]}>
            {es ? "Únete a una sesión" : "Join a session"}
          </Text>
          <Text style={ui.detail}>
            {es
              ? "Lee subtítulos en vivo en uno o dos idiomas."
              : "Follow live captions in one or both languages."}
          </Text>
          <View
            style={[
              ui.row,
              styles.field,
              focus && { borderColor: paper.accent },
              !!error && { borderColor: paper.alert },
            ]}
          >
            <Link2 size={21} color={paper.muted} />
            <TextInput
              value={value}
              onChangeText={(text) => {
                setValue(text);
                setError("");
              }}
              editable={!busy}
              autoCapitalize="none"
              autoCorrect={false}
              spellCheck={false}
              onFocus={() => setFocus(true)}
              onBlur={() => setFocus(false)}
              placeholder={placeholder}
              accessibilityLabel={placeholder}
              placeholderTextColor="#667586"
              style={styles.input}
              returnKeyType="go"
              onSubmitEditing={submit}
            />
            {!!value && (
              <Action
                label={es ? "Borrar" : "Clear"}
                icon={X}
                onPress={() => {
                  setValue("");
                  setError("");
                }}
              />
            )}
          </View>
          {!!error && (
            <Text role="alert" style={styles.error}>
              {error}
            </Text>
          )}
          <Button
            primary
            disabled={busy}
            icon={ArrowRight}
            onPress={submit}
            label={
              invite && "token" in invite
                ? es
                  ? "Leer transcripción"
                  : "Read transcript"
                : es
                  ? "Unirse"
                  : "Join session"
            }
          />
          <Button
            icon={ScanQrCode}
            onPress={() => setSheet("scan")}
            disabled={busy}
            label={scan}
            style={{ borderColor: "#9EAAB5" }}
          />
        </View>
        <Pressable
          accessibilityRole="button"
          onPress={demo ? start : () => setSheet("help")}
          disabled={busy}
          style={({ pressed }) => [ui.row, styles.more, pressed && ui.pressed]}
        >
          {demo ? <AudioLines color={paper.gold} /> : <CircleHelp size={18} color={paper.accent} />}
          <Text style={styles.moreText}>
            {demo ? (es ? "Probar demostración" : "Try a live demo") : help}
          </Text>
        </Pressable>
      </ScrollView>
      {sheet && (
        <Modal animationType="slide" presentationStyle="pageSheet" onRequestClose={() => setSheet(undefined)}>
          <SafeAreaView style={styles.modal}>
            <Action label={es ? "Cerrar" : "Close"} icon={X} onPress={() => setSheet(undefined)} />
            <ScrollView contentContainerStyle={styles.sheet}>
              <Text style={ui.title}>{sheet === "help" ? help : scan}</Text>
              {sheet === "scan" ? (
                <Scanner join={join} />
              ) : (
                <>
                  <Text style={ui.detail}>
                    {es
                      ? "Pide al anfitrión el código de 8 caracteres o el enlace. También puedes escanear el código QR con la cámara. No necesitas una cuenta."
                      : "Ask the host for an 8-character code or link. You can also scan the QR code with your camera. No account needed."}
                  </Text>
                  <Text style={ui.detail}>
                    {es
                      ? "Para leer una transcripción compartida, pega el enlace aquí."
                      : "To read a shared transcript, paste its link on the home screen."}
                  </Text>
                  <Button icon={ScanQrCode} label={scan} onPress={() => setSheet("scan")} />
                </>
              )}
            </ScrollView>
          </SafeAreaView>
        </Modal>
      )}
    </KeyboardAvoidingView>
  );
}

function Scanner({ join }: { join: Join }) {
  const es = useContext(Spanish);
  const [permission, request] = useCameraPermissions();
  const [invalid, setInvalid] = useState(false);
  const [failed, setFailed] = useState(false);
  if (!permission) return null;
  if (failed)
    return (
      <Text style={ui.detail}>
        {es ? "Cámara no disponible. Escribe el código." : "Camera unavailable. Enter the code instead."}
      </Text>
    );
  if (!permission.granted)
    return (
      <>
        <Text style={ui.detail}>
          {es
            ? "Activa la cámara para escanear el código del anfitrión o vuelve e introduce el código a mano."
            : "Enable the camera to scan the host’s code, or go back to enter it by hand."}
        </Text>
        {permission.canAskAgain ? (
          <Button
            label={es ? "Permitir cámara" : "Allow camera"}
            primary
            onPress={() => request().catch(() => setFailed(true))}
          />
        ) : (
          Platform.OS !== "web" && (
            <Button label={es ? "Abrir ajustes" : "Open settings"} onPress={() => Linking.openSettings()} />
          )
        )}
      </>
    );
  return (
    <>
      <View style={styles.camera}>
        <CameraView
          style={ui.flex}
          facing="back"
          barcodeScannerSettings={{ barcodeTypes: ["qr"] }}
          onMountError={() => setFailed(true)}
          onBarcodeScanned={({ data }) => {
            const invite = parseInvite(data, webOrigin);
            if (invite) join(invite);
            else setInvalid(true);
          }}
        />
      </View>
      <Text style={ui.detail}>
        {invalid
          ? es
            ? "Este código no es de Recording Angel."
            : "This isn’t a Recording Angel code."
          : es
            ? "Apunta al código del anfitrión."
            : "Point your camera at the host’s QR code."}
      </Text>
    </>
  );
}

const styles = StyleSheet.create({
  container: { flexGrow: 1, width: "100%", maxWidth: 640, alignSelf: "center" },
  header: { paddingHorizontal: 20, paddingTop: 10, paddingBottom: 4, gap: 7 },
  mark: { width: 48, height: 48 },
  brand: {
    flex: 1,
    fontSize: 24,
    lineHeight: 31,
    paddingTop: 6,
    fontFamily: font.title,
    letterSpacing: -0.7,
    color: paper.ink,
  },
  locale: { minHeight: 46, gap: 5, paddingHorizontal: 6 },
  language: { fontFamily: font.strong, color: paper.ink, fontSize: 14 },
  heading: { fontSize: 40, lineHeight: 46, paddingTop: 5, marginBottom: -10 },
  form: { width: "100%", maxWidth: 460, paddingHorizontal: 26, alignSelf: "center", gap: 13, marginTop: 8 },
  field: {
    marginTop: 14,
    paddingLeft: 18,
    paddingRight: 6,
    gap: 10,
    backgroundColor: "#FFFFFF",
    borderWidth: 1.35,
    borderColor: "#C4CBD0",
    borderRadius: 16,
  },
  input: {
    flex: 1,
    fontFamily: font.text,
    fontSize: 17,
    minHeight: 58,
    color: paper.ink,
    paddingVertical: 12,
  },
  error: { fontFamily: font.text, fontSize: 15, color: paper.alert },
  more: { alignSelf: "center", gap: 8, minHeight: 54, marginVertical: 18, paddingHorizontal: 16 },
  moreText: { fontFamily: font.strong, fontSize: 15, color: paper.accent },
  modal: { flex: 1, paddingHorizontal: 20, backgroundColor: paper.page },
  sheet: { gap: 24, width: "100%", maxWidth: 400, alignSelf: "center", paddingVertical: 32 },
  camera: { aspectRatio: 1, borderRadius: 22, overflow: "hidden", backgroundColor: paper.ink },
});
