import { useCallback, useEffect, useState } from "react";

export type Route = "home" | "app";

function routeFromHash(): Route {
  return window.location.hash.startsWith("#/app") ? "app" : "home";
}

export function useRouter() {
  const [route, setRoute] = useState<Route>(() => routeFromHash());

  useEffect(() => {
    const onHash = () => setRoute(routeFromHash());
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);

  const navigate = useCallback((next: Route) => {
    const hash = next === "app" ? "#/app" : "#/";
    if (window.location.hash !== hash) {
      window.history.pushState({}, "", hash);
      setRoute(next);
    }
    window.scrollTo({ top: 0, behavior: "instant" as ScrollBehavior });
  }, []);

  return { route, navigate };
}
