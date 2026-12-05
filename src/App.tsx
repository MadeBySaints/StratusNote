import { useCallback } from "react";
import { AppShell } from "./components/AppShell";
import { Landing } from "./components/Landing";
import { useRouter } from "./hooks/useRouter";
import { StoreProvider } from "./lib/store";

export default function App() {
  const { route, navigate } = useRouter();

  const handleHome = useCallback(() => navigate("home"), [navigate]);

  return (
    <StoreProvider>
      {route === "home" ? (
        <Landing onStart={() => navigate("app")} />
      ) : (
        <AppShell onHome={handleHome} />
      )}
    </StoreProvider>
  );
}
