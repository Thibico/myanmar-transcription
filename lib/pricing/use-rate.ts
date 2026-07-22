"use client";

import { useEffect, useState } from "react";
import { FALLBACK_RATE, type EffectiveRate } from "./format";

/**
 * The current cost-estimate rate, fetched once per mount.
 *
 * Starts from the published default rather than null, so estimates render
 * immediately and simply sharpen if the catalog reports something different.
 * A failed fetch leaves the default in place — an advisory number should
 * degrade quietly, never blank out or throw.
 */
export function useRate(): EffectiveRate {
  const [rate, setRate] = useState<EffectiveRate>(FALLBACK_RATE);

  useEffect(() => {
    let cancelled = false;
    fetch("/api/pricing")
      .then((r) => (r.ok ? r.json() : null))
      .then((body: EffectiveRate | null) => {
        if (!cancelled && body?.usdPerMinute) setRate(body);
      })
      .catch(() => {
        /* keep the default */
      });
    return () => {
      cancelled = true;
    };
  }, []);

  return rate;
}
