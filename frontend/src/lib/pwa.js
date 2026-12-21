import { useEffect, useState } from "react";

const standalone = () => window.matchMedia("(display-mode: standalone)").matches || window.navigator.standalone === true;
export const isIOS = () => /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);

export function useInstall() {
  const [prompt, setPrompt] = useState(() => window.__tqInstallPrompt || null);
  const [installed, setInstalled] = useState(standalone());
  const [update, setUpdate] = useState(false);
  useEffect(() => {
    const ready = () => setPrompt(window.__tqInstallPrompt);
    const done = () => { setInstalled(true); setPrompt(null); };
    const upd = () => setUpdate(true);
    window.addEventListener("tq-installable", ready);
    window.addEventListener("tq-installed", done);
    window.addEventListener("tq-sw-update", upd);
    return () => {
      window.removeEventListener("tq-installable", ready);
      window.removeEventListener("tq-installed", done);
      window.removeEventListener("tq-sw-update", upd);
    };
  }, []);
  const install = async () => {
    if (!prompt) return false;
    prompt.prompt();
    const { outcome } = await prompt.userChoice;
    window.__tqInstallPrompt = null;
    setPrompt(null);
    if (outcome === "accepted") setInstalled(true);
    return outcome === "accepted";
  };
  return { canPrompt: !!prompt, installed, install, update };
}
