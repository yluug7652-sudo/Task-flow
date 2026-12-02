"use client";
import { useSyncExternalStore } from "react";
export { motion } from "framer-motion";
// CSS is an external store. Stable snapshots avoid cascading effect/setState renders.
const serverTokens = {
  duration: 0,
  distance: 0,
  ease: [0, 0, 1, 1] as [number, number, number, number],
};
let cached = serverTokens;
let key = "";
function snapshot() {
  const css = getComputedStyle(document.documentElement);
  const values = [
    "--motion-duration",
    "--motion-distance",
    "--motion-easing",
  ].map((k) => css.getPropertyValue(k).trim());
  if (values.join("|") !== key) {
    key = values.join("|");
    cached = {
      duration: parseFloat(values[0]!) / 1000,
      distance: parseFloat(values[1]!),
      ease: values[2]!.split(",").map(Number) as [
        number,
        number,
        number,
        number,
      ],
    };
  }
  return cached;
}
function subscribe(update: () => void) {
  const media = window.matchMedia("(prefers-reduced-motion: reduce)");
  media.addEventListener("change", update);
  return () => media.removeEventListener("change", update);
}
export function useMotionTokens() {
  return useSyncExternalStore(subscribe, snapshot, () => serverTokens);
}
