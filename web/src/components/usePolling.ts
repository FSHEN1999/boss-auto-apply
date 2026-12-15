import { useEffect, useRef, useState } from "react";

/**
 * Interval polling that pauses while the tab is hidden and never overlaps
 * requests — the console polls a snapshot endpoint that reads several files.
 */
export function usePolling<T>(fetcher: () => Promise<T>, intervalMs: number) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string>("");
  const [loading, setLoading] = useState(true);
  const fetcherRef = useRef(fetcher);
  const busy = useRef(false);

  fetcherRef.current = fetcher;

  useEffect(() => {
    let alive = true;
    let timer = 0;

    const tick = async () => {
      if (busy.current || document.hidden) return;
      busy.current = true;
      try {
        const next = await fetcherRef.current();
        if (!alive) return;
        setData(next);
        setError("");
      } catch (err) {
        if (alive) setError(err instanceof Error ? err.message : String(err));
      } finally {
        busy.current = false;
        if (alive) setLoading(false);
      }
    };

    tick();
    timer = window.setInterval(tick, intervalMs);

    const onVisible = () => {
      if (!document.hidden) tick();
    };
    document.addEventListener("visibilitychange", onVisible);

    return () => {
      alive = false;
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [intervalMs]);

  return { data, error, loading, refresh: () => fetcherRef.current().then(setData) };
}
