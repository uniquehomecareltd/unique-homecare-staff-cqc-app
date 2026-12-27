import { useEffect, useState } from "react";

export function useFeatures() {
  const [features, setFeatures] = useState({ ai: false, email: false, loaded: false });

  useEffect(() => {
    let cancelled = false;
    fetch("/api/features", { credentials: "include" })
      .then((res) => (res.ok ? res.json() : { ai: false, email: false }))
      .then((data: { ai?: boolean; email?: boolean }) => {
        if (!cancelled) setFeatures({ ai: Boolean(data.ai), email: Boolean(data.email), loaded: true });
      })
      .catch(() => {
        if (!cancelled) setFeatures({ ai: false, email: false, loaded: true });
      });
    return () => {
      cancelled = true;
    };
  }, []);

  return features;
}
