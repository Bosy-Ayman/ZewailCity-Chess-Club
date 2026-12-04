import { useState, useEffect, useCallback, useRef } from "react";
import { safeSetLocalStorage } from "./api";

const MEMORY_CACHE = new Map();
const IN_FLIGHT_REVALIDATIONS = new Map();
const STORAGE_PREFIX = "zc_swr_v1:";

const readPersistedEntry = (key) => {
  if (MEMORY_CACHE.has(key)) {
    return MEMORY_CACHE.get(key);
  }
  try {
    const raw = localStorage.getItem(`${STORAGE_PREFIX}${key}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === "object" && "data" in parsed) {
      MEMORY_CACHE.set(key, parsed);
      return parsed;
    }
  } catch (e) {
    // Ignore malformed localStorage cache entries
  }
  return null;
};

const writePersistedEntry = (key, data, persist = true) => {
  const entry = { data, updatedAt: Date.now() };
  MEMORY_CACHE.set(key, entry);
  if (persist) {
    try {
      const serialized = JSON.stringify(entry);
      if (serialized.length <= 1500000) {
        safeSetLocalStorage(`${STORAGE_PREFIX}${key}`, serialized);
      }
    } catch (e) {
      // Skip localStorage if serialization fails
    }
  }
  return entry;
};

export const primeSWRCache = (key, data, persist = true) => {
  if (!key) return null;
  return writePersistedEntry(key, data, persist);
};

export const clearSWRCache = (keyPrefix = "") => {
  if (!keyPrefix) {
    MEMORY_CACHE.clear();
    try {
      Object.keys(localStorage)
        .filter((k) => k.startsWith(STORAGE_PREFIX))
        .forEach((k) => localStorage.removeItem(k));
    } catch (e) {
      // Ignore storage errors
    }
    return;
  }

  for (const k of MEMORY_CACHE.keys()) {
    if (k.startsWith(keyPrefix)) MEMORY_CACHE.delete(k);
  }
  try {
    Object.keys(localStorage)
      .filter((k) => k.startsWith(`${STORAGE_PREFIX}${keyPrefix}`))
      .forEach((k) => localStorage.removeItem(k));
  } catch (e) {
    // Ignore storage errors
  }
};

/**
 * Stale-while-revalidate hook with localStorage persistence and last-known-data fallback.
 * On repeat visits, cached data renders immediately while fresh data is fetched in the background.
 * If revalidation fails or times out, the last known data is preserved alongside an error state.
 */
export const useSWRData = (key, fetcher, options = {}) => {
  const {
    enabled = true,
    persist = true,
    staleTimeMs = 30000,
    fallbackData = null,
    onSuccess,
  } = options;

  const fetcherRef = useRef(fetcher);
  fetcherRef.current = fetcher;

  const onSuccessRef = useRef(onSuccess);
  onSuccessRef.current = onSuccess;

  const initialEntry = key ? readPersistedEntry(key) : null;
  const [data, setData] = useState(() =>
    initialEntry && initialEntry.data !== undefined ? initialEntry.data : fallbackData
  );
  const [error, setError] = useState(null);
  const [isLoading, setIsLoading] = useState(() => Boolean(enabled && key && !initialEntry));
  const [isValidating, setIsValidating] = useState(false);
  const [isStale, setIsStale] = useState(() =>
    initialEntry ? Date.now() - initialEntry.updatedAt > staleTimeMs : false
  );

  const dataRef = useRef(data);
  dataRef.current = data;

  // Sync state if key changes dynamically
  useEffect(() => {
    if (!key) return;
    const cached = readPersistedEntry(key);
    if (cached && cached.data !== undefined) {
      setData(cached.data);
      setIsLoading(false);
      setIsStale(Date.now() - cached.updatedAt > staleTimeMs);
    } else {
      setData(fallbackData);
      setIsLoading(Boolean(enabled));
      setIsStale(false);
    }
    setError(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  const revalidate = useCallback(
    async ({ force = false } = {}) => {
      if (!key || !enabled || typeof fetcherRef.current !== "function") return null;

      const existing = readPersistedEntry(key);
      const dedupWindowMs = Math.min(staleTimeMs, 1500);
      if (!force && existing && dedupWindowMs > 0 && Date.now() - existing.updatedAt < dedupWindowMs) {
        // Avoid redundant immediate refetches right after hydration
        setIsLoading(false);
        return existing.data;
      }

      if (dataRef.current === null || dataRef.current === undefined) {
        setIsLoading(true);
      }
      setIsValidating(true);

      let requestPromise = IN_FLIGHT_REVALIDATIONS.get(key);
      if (!requestPromise || force) {
        requestPromise = Promise.resolve()
          .then(() => fetcherRef.current())
          .finally(() => {
            if (IN_FLIGHT_REVALIDATIONS.get(key) === requestPromise) {
              IN_FLIGHT_REVALIDATIONS.delete(key);
            }
          });
        IN_FLIGHT_REVALIDATIONS.set(key, requestPromise);
      }

      try {
        const freshData = await requestPromise;
        writePersistedEntry(key, freshData, persist);
        setData(freshData);
        setError(null);
        setIsStale(false);
        setIsLoading(false);
        setIsValidating(false);
        if (typeof onSuccessRef.current === "function") {
          onSuccessRef.current(freshData);
        }
        return freshData;
      } catch (err) {
        setError(err instanceof Error ? err : new Error(String(err || "Request failed")));
        setIsStale(Boolean(dataRef.current !== null && dataRef.current !== undefined));
        setIsLoading(false);
        setIsValidating(false);
        return null;
      }
    },
    [enabled, key, persist, staleTimeMs]
  );

  useEffect(() => {
    if (!enabled || !key) return undefined;
    let active = true;
    const run = async () => {
      if (!active) return;
      await revalidate();
    };
    run();
    return () => {
      active = false;
    };
  }, [enabled, key, revalidate]);

  const mutate = useCallback(
    (updater, shouldPersist = persist) => {
      setData((prev) => {
        const next = typeof updater === "function" ? updater(prev) : updater;
        if (key && next !== undefined) {
          writePersistedEntry(key, next, shouldPersist);
        }
        return next;
      });
    },
    [key, persist]
  );

  const retry = useCallback(() => revalidate({ force: true }), [revalidate]);

  return {
    data,
    error,
    isLoading,
    isValidating,
    isStale,
    retry,
    mutate,
  };
};
