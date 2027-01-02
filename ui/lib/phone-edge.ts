/**
 * iOS takes the colour behind the clock from what is fixed or sticky at the
 * upper edge, as the app's heading is, and keeps it on a page that has nothing
 * there, as Connect's first page. So that page's own colour lies there for a
 * moment as the app goes. Only iPhones and iPads know -webkit-touch-callout.
 */
export function clearEdge(): void {
  if (!globalThis.CSS?.supports?.("-webkit-touch-callout", "none")) return;
  const strip = document.createElement("div");
  strip.style.cssText =
    "position:fixed;top:0;left:0;right:0;height:12px;pointer-events:none";
  strip.style.backgroundColor = getComputedStyle(
    document.documentElement,
  ).backgroundColor;
  document.body.append(strip);
  requestAnimationFrame(() => setTimeout(() => strip.remove(), 100));
}
