import React, { useState } from "react";
import { StatusBar } from "expo-status-bar";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { MenuScreen } from "./src/MenuScreen";
import { FormDemo } from "./src/form/FormDemo";
import { FeaturesDemo } from "./src/features/FeaturesDemo";
import { AsyncDemo } from "./src/async/AsyncDemo";
import { NestedDemo } from "./src/nested/NestedDemo";

type Screen = "menu" | "form" | "features" | "async" | "nested";

export default function App() {
  return (
    <SafeAreaProvider>
      <StatusBar style="dark" />
      <Screens />
    </SafeAreaProvider>
  );
}

function Screens() {
  const [screen, setScreen] = useState<Screen>("menu");

  if (screen === "form") {
    return <FormDemo onBack={() => setScreen("menu")} />;
  }

  if (screen === "features") {
    return <FeaturesDemo onBack={() => setScreen("menu")} />;
  }

  if (screen === "async") {
    return <AsyncDemo onBack={() => setScreen("menu")} />;
  }

  if (screen === "nested") {
    return <NestedDemo onBack={() => setScreen("menu")} />;
  }

  return <MenuScreen onSelect={setScreen} />;
}
