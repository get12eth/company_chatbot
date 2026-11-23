import { useEffect, useState } from "react";
import { setTokenScope } from "./api";
import ChatApp from "./components/ChatApp";
import ManagerApp from "./components/ManagerApp";

type Route = { kind: "chat"; slug: string } | { kind: "manager" };

/** "#/chat/<slug>" is the shared chat-only page; anything else is the document manager's dashboard. */
function parseRoute(): Route {
  const m = window.location.hash.match(/^#\/chat\/([a-z0-9-]+)\/?$/);
  return m ? { kind: "chat", slug: m[1] } : { kind: "manager" };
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

  return route.kind === "chat" ? <ChatApp key={route.slug} slug={route.slug} /> : <ManagerApp key="manager" />;
}
