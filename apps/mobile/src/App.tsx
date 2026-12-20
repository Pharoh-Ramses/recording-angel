import { useEffect, useState } from "react";
import { BackHandler, Linking, Platform, View } from "react-native";
import { SafeAreaProvider, SafeAreaView } from "react-native-safe-area-context";
import { StatusBar } from "expo-status-bar";
import { useFonts } from "expo-font";
import { DMSans_400Regular } from "@expo-google-fonts/dm-sans/400Regular";
import { DMSans_600SemiBold } from "@expo-google-fonts/dm-sans/600SemiBold";
import { Newsreader_500Medium } from "@expo-google-fonts/newsreader/500Medium";
import { Home } from "./Home";
import { parseInvite, type Invite } from "./invite";
import { webOrigin } from "./service";
import { night, paper, Spanish, Theme, ui } from "./ui";
import { Live, Shared } from "./Reader";

export default function App() {
  const [ready, error] = useFonts({
    DM: DMSans_400Regular,
    DMSemi: DMSans_600SemiBold,
    Newsreader: Newsreader_500Medium,
  });
  const [invite, setInvite] = useState<Invite>();
  const [es, setEs] = useState(() => Intl.DateTimeFormat().resolvedOptions().locale.startsWith("es"));
  const [dark, setDark] = useState(false);
  const theme = invite && dark ? night : paper;

  useEffect(() => {
    function handle({ url }: { url: string }) {
      const next = parseInvite(url, webOrigin);
      if (next) setInvite(next);
    }
    const sub = Linking.addEventListener("url", handle);
    void Linking.getInitialURL().then((url) => {
      if (url) handle({ url });
    });
    return () => sub.remove();
  }, []);

  useEffect(() => {
    if (!invite || Platform.OS !== "android") return;
    const sub = BackHandler.addEventListener("hardwareBackPress", () => {
      setInvite(undefined);
      return true;
    });
    return () => sub.remove();
  }, [invite]);

  const actions = { leave: () => setInvite(undefined), toggleTheme: () => setDark(!dark) };
  return (
    <SafeAreaProvider>
      <Theme.Provider value={theme}>
        <Spanish.Provider value={es}>
          <StatusBar style={theme === night ? "light" : "dark"} />
          <SafeAreaView style={[ui.flex, { backgroundColor: theme.page }]}>
            {!ready && !error ? (
              <View />
            ) : !invite ? (
              <Home join={setInvite} toggleLanguage={() => setEs(!es)} />
            ) : "code" in invite ? (
              <Live key={invite.code} {...invite} {...actions} />
            ) : (
              <Shared key={invite.token} token={invite.token} {...actions} />
            )}
          </SafeAreaView>
        </Spanish.Provider>
      </Theme.Provider>
    </SafeAreaProvider>
  );
}
