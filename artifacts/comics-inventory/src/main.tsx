import { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import App from "./App";
import PublicShell, { parsePublicHash } from "./components/PublicShell";
import "./index.css";
import { initAnalytics } from "./analytics";

// Dec 3 2026: #wrapped / #wrapped-pull / #wrapped-timeline are public (no sign-in) so they
// can be shared. Any other address — including the public pages' Home button — is the app,
// behind the password gate as before.
function Root() {
  const [route, setRoute] = useState(() => parsePublicHash(window.location.hash));
  useEffect(() => {
    const on = () => setRoute(parsePublicHash(window.location.hash));
    window.addEventListener("hashchange", on);
    window.addEventListener("popstate", on);
    return () => { window.removeEventListener("hashchange", on); window.removeEventListener("popstate", on); };
  }, []);
  return route ? <PublicShell route={route} /> : <App />;
}

createRoot(document.getElementById("root")!).render(<Root />);
initAnalytics();

// Offline support — cache the app + cover images so it works with no connection.
if ("serviceWorker" in navigator) {
  window.addEventListener("load", () => {
    navigator.serviceWorker.register(`${import.meta.env.BASE_URL}sw.js`).catch(() => {});
  });
}
