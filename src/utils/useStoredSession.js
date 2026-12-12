import { useSyncExternalStore } from "react";
import { hasStoredSession, SESSION_ENDED_EVENT } from "./session";

const subscribe = (onChange) => {
  window.addEventListener(SESSION_ENDED_EVENT, onChange);
  window.addEventListener("storage", onChange);
  return () => {
    window.removeEventListener(SESSION_ENDED_EVENT, onChange);
    window.removeEventListener("storage", onChange);
  };
};

export const useStoredSession = () => useSyncExternalStore(subscribe, hasStoredSession);
