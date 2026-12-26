import { relaunch, exit } from "@tauri-apps/plugin-process";
import { useEffect, useRef, useState } from "react";
import { getVersion } from "@tauri-apps/api/app";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { check, type Update } from "@tauri-apps/plugin-updater";
import { desktop } from "./index";
import { pauseMonitoring, resumeMonitoring } from "../monitoring/sync";

export function useDesktopUpdates(busy: boolean) {
  const [version, setVersion] = useState("");
  const [message, setMessage] = useState("");
  const [working, setWorking] = useState(false);
  const [ready, setReady] = useState(false);
  const [notes, setNotes] = useState("");
  const staged = useRef<Update | null>(null);
  const running = useRef(false);
  const busyRef = useRef(busy);
  busyRef.current = busy;

  async function checkUpdates() {
    if (!desktop || running.current || staged.current) return;
    running.current = true;
    setWorking(true);
    setMessage("Проверяем обновления…");
    let update: Update | null = null;
    try {
      update = await check({ timeout: 30000 });
      if (!update) {
        setMessage("Установлена последняя версия.");
        return;
      }
      setMessage("Загружаем версию " + update.version + "…");
      await update.download(undefined, { timeout: 300000 });
      staged.current = update;
      setReady(true);
      setNotes(update.body || "");
      setMessage(
        "Версия " +
          update.version +
          " загружена. Обновление установится при закрытии приложения.",
      );
    } catch {
      if (update) await update.close().catch(() => undefined);
      setMessage(
        "Не удалось проверить или загрузить обновление. Повторим через час.",
      );
    } finally {
      running.current = false;
      setWorking(false);
    }
  }

  async function install(restart: boolean) {
    if (!staged.current || running.current || busyRef.current) return;
    running.current = true;
    setWorking(true);
    try {
      setMessage("Завершаем синхронизацию перед установкой…");
      await pauseMonitoring();
      await staged.current.install({ restartAfterInstall: restart });
      staged.current = null;
      if (restart) await relaunch();
      else await exit(0);
    } catch {
      resumeMonitoring();
      await staged.current?.close().catch(() => undefined);
      staged.current = null;
      setReady(false);
      setMessage(
        "Не удалось установить обновление. Проверьте обновления повторно.",
      );
    } finally {
      running.current = false;
      setWorking(false);
    }
  }

  useEffect(() => {
    if (!desktop) return;
    void getVersion().then(setVersion);
    void checkUpdates();
    const timer = window.setInterval(() => void checkUpdates(), 3600000);
    const listener = getCurrentWindow().onCloseRequested((event) => {
      if (!staged.current) return;
      event.preventDefault();
      if (busyRef.current) {
        setMessage(
          "Дождитесь завершения операции перед установкой обновления.",
        );
        return;
      }
      void install(false);
    });
    return () => {
      window.clearInterval(timer);
      void listener.then((unlisten) => unlisten()).catch(() => undefined);
    };
  }, []);

  return { version, message, working, ready, notes, checkUpdates, install };
}
