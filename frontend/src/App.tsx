import { useEffect, useState } from "react";
import { setTokenScope } from "./api";
import ChatApp from "./components/ChatApp";
import ManagerApp from "./components/ManagerApp";

type Route =
  | { kind: "chat"; slug: string; verifyToken?: string; resetToken?: string }
  | { kind: "manager"; verifyToken?: string; resetToken?: string };

/** Parses "#/chat/<slug>", "#/verify-email?token=...", and "#/reset-password?token=...". */
function parseRoute(): Route {
  const hash = window.location.hash || "";
  const [path, query = ""] = hash.split("?");
  const params = new URLSearchParams(query);

  const chatMatch = path.match(/^#\/chat\/([a-z0-9-]+)\/?$/);
  if (chatMatch) {
    return {
      kind: "chat",
      slug: chatMatch[1],
      verifyToken: params.get("verify") || undefined,
      resetToken: params.get("reset") || undefined,
    };
  }
  if (path === "#/verify-email") {
    return { kind: "manager", verifyToken: params.get("token") || undefined };
  }
  if (path === "#/reset-password") {
    return { kind: "manager", resetToken: params.get("token") || undefined };
  }
  return { kind: "manager" };
}

export default function App() {
  const [route, setRoute] = useState<Route>(parseRoute);

  useEffect(() => {
    const onHash = () => setRoute(parseRoute());
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);

  // Each screen keeps its own sign-in, so a chat user never shares a session with the dashboard.
  setTokenScope(route.kind === "chat" ? `chat_${route.slug}` : "manager");

  return route.kind === "chat" ? (
    <ChatApp
      key={route.slug}
      slug={route.slug}
      verifyToken={route.verifyToken}
      resetToken={route.resetToken}
    />
  ) : (
    <ManagerApp
      key="manager"
      verifyToken={route.verifyToken}
      resetToken={route.resetToken}
    />
  );
}
