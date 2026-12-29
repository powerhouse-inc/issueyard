/**
 * Where the picture in the viewer is, and all that moves it: fingers, a mouse,
 * the wheel, a touchpad and keys. The place goes straight into the viewer's
 * style, so nothing is drawn anew while a finger is on it.
 */
import { followFingers } from "./fingers.js";
import {
  closeUp,
  type Place,
  type Point,
  type Scene,
  settled,
  wheelZoom,
  WHOLE,
  zoomAt,
} from "./zoom.js";

/** How long a picture glides to its place, as in style.css (`data-glide`). */
const GLIDE_MS = 260;
/** By how much a button or a key zooms, and an arrow key moves, in pixels. */
export const STEP = 1.5;
const MOVE = 90;
/** How far from its edge a phone sees a swipe of its own, in pixels. */
const EDGE = 24;

/** The viewer as it was drawn last. */
export type Drawn = {
  scene: Scene;
  /** To the next picture, 1, or the one before, -1. */
  onGo: (step: 1 | -1) => void;
  onClose: () => void;
  onZoom: (zoom: number) => void;
};

/**
 * Runs the viewer `view`, whose `surface` holds the pictures. In there,
 * `[data-track]` moves them all, and `[data-shown]` is the one in the middle.
 */
export function runStage(
  view: HTMLElement,
  surface: HTMLElement,
  drawn: () => Drawn,
) {
  let place = WHOLE;
  /** Until when it is on its way there. */
  let glides = 0;
  let leaving = false;
  /** The viewer closes once the picture has left. */
  let later: ReturnType<typeof setTimeout> | undefined;

  const show = (next: Place, glide = false) => {
    place = next;
    glides = glide ? performance.now() + GLIDE_MS : 0;
    view.toggleAttribute("data-glide", glide);
    const { scene, onZoom } = drawn();
    const { zoom, x, y, slide, drop } = next;
    const fade = 1 - Math.abs(drop) / Math.max(1, scene.screen.height / 2);
    const values = {
      zoom: `${zoom}`,
      x: `${x}px`,
      y: `${y}px`,
      slide: `${slide}px`,
      drop: `${drop}px`,
      fade: `${Math.max(0, fade)}`,
    };
    for (const [name, value] of Object.entries(values))
      view.style.setProperty(`--iy-picture-${name}`, value);
    onZoom(zoom);
  };
  /** Where it is at this moment, also on its way somewhere. */
  const seen = (): Place => {
    if (performance.now() > glides) return place;
    const [track, picture] = ["[data-track]", "[data-shown]"].map((part) => {
      const element = surface.querySelector(part);
      return (
        element && new DOMMatrixReadOnly(getComputedStyle(element).transform)
      );
    });
    if (!track || !picture) return place;
    const zoom = Math.hypot(picture.a, picture.b);
    return {
      zoom: Math.round(zoom * 1000) / 1000,
      x: picture.e,
      y: picture.f,
      slide: Math.round(track.e),
      drop: Math.round(track.f),
    };
  };
  const spotOf = ({
    clientX,
    clientY,
  }: Record<"clientX" | "clientY", number>) => {
    const { left, top, width, height } = view.getBoundingClientRect();
    return { x: clientX - left - width / 2, y: clientY - top - height / 2 };
  };

  const zoomTo = (
    zoom: number,
    at: Point = WHOLE,
    from = place,
    glide = true,
  ) => {
    show(settled(zoomAt(from, zoom, at), drawn().scene, at), glide);
  };
  const zoomBy = (by: number) => zoomTo(place.zoom * by);
  const closer = (at: Point) =>
    zoomTo(place.zoom > 1 ? 1 : closeUp(drawn().scene), at);
  const move = (x: number, y: number) =>
    show(
      settled({ ...place, x: place.x + x, y: place.y + y }, drawn().scene),
      true,
    );
  const go = (step: 1 | -1) => {
    const { scene, onGo } = drawn();
    if (!(step === 1 ? scene.after : scene.before)) return;
    onGo(step);
  };

  /** Whether it is a mouse, and whether it came down on the picture. */
  let mouse = false;
  let onPicture = false;
  let clicked: (() => void) | undefined;
  const fingers = followFingers(() => drawn().scene, {
    show,
    go,
    close() {
      // It leaves the way it was pulled, and the page shows again.
      const { scene, onClose } = drawn();
      leaving = true;
      show(
        { ...place, drop: Math.sign(place.drop) * scene.screen.height },
        true,
      );
      later = setTimeout(onClose, GLIDE_MS * 0.6);
    },
    tap(at, again) {
      if (mouse) {
        // The click that follows would else hit what is under the viewer. And
        // the second one of a double click would undo the first.
        if (!onPicture) clicked = drawn().onClose;
        else if (!again) clicked = () => closer(at);
        return;
      }
      if (again) closer(at);
    },
  });

  const gone = new AbortController();
  const { signal } = gone;
  // Only a listener that isn't passive can keep the browser out of it.
  const ours = { signal, passive: false };
  // Else it takes a flick for a page that still glides, and a tap on a button
  // right after it only for a halt. And a finger that rests brings up its menu.
  // At the edges, an iPhone's own swipe goes back.
  surface.addEventListener(
    "touchstart",
    (e) => {
      const { x } = spotOf(e.touches[0]);
      const edge = drawn().scene.screen.width / 2 - EDGE;
      if (e.touches.length > 1 || Math.abs(x) < edge) e.preventDefault();
    },
    ours,
  );
  const timed = (e: PointerEvent) => ({ ...spotOf(e), at: e.timeStamp });
  surface.addEventListener(
    "pointerdown",
    (e) => {
      if (e.button !== 0 || leaving) return;
      mouse = e.pointerType === "mouse";
      onPicture = !!(e.target as Element).closest("[data-shown]");
      clicked = undefined;
      surface.setPointerCapture(e.pointerId);
      // A finger halts it where it is. A mouse lets it get there, or the second
      // press of a double click would stop what the first one began.
      if (!mouse) show(seen());
      fingers.down(e.pointerId, timed(e), place, e.isPrimary, !mouse);
    },
    { signal },
  );
  surface.addEventListener(
    "pointermove",
    (e) => fingers.move(e.pointerId, timed(e)),
    { signal },
  );
  surface.addEventListener(
    "pointerup",
    (e) => fingers.up(e.pointerId, e.timeStamp),
    { signal },
  );
  surface.addEventListener("pointercancel", () => fingers.cancel(), { signal });
  surface.addEventListener("click", () => clicked?.(), { signal });

  view.addEventListener(
    "wheel",
    (e) => {
      e.preventDefault();
      if (leaving) return;
      const now = seen();
      zoomTo(now.zoom * wheelZoom(e), spotOf(e), now, false);
    },
    ours,
  );
  // Safari's own events. They come for fingers on a screen too, which are
  // followed already, and are all that a touchpad's pinch tells there.
  let started = 1;
  const pinch = (e: Event) => {
    e.preventDefault();
    if (matchMedia("(pointer: coarse)").matches) return;
    const { scale, clientX, clientY } = e as Event &
      Record<"scale" | "clientX" | "clientY", number>;
    if (e.type === "gesturestart") started = place.zoom;
    zoomTo(started * scale, spotOf({ clientX, clientY }), place, false);
  };
  view.addEventListener("gesturestart", pinch, ours);
  view.addEventListener("gesturechange", pinch, ours);

  const keys: Partial<Record<string, () => void>> = {
    ArrowLeft: () => (place.zoom > 1 ? move(MOVE, 0) : go(-1)),
    ArrowRight: () => (place.zoom > 1 ? move(-MOVE, 0) : go(1)),
    ArrowUp: () => move(0, MOVE),
    ArrowDown: () => move(0, -MOVE),
    "+": () => zoomBy(STEP),
    "=": () => zoomBy(STEP),
    "-": () => zoomBy(1 / STEP),
    "0": () => zoomTo(1),
  };
  return {
    /** What a key does to the picture, and whether it does something. */
    key(name: string): boolean {
      const act = keys[name];
      act?.();
      return act !== undefined;
    },
    zoomBy,
    zoomTo: (zoom: number) => zoomTo(zoom),
    /** Another picture is drawn. */
    begin: () => show(WHOLE),
    /**
     * The screen changed, or the picture turned out to be larger. One that is
     * on its way goes on.
     */
    settle: () =>
      show(settled(place, drawn().scene), performance.now() < glides),
    end() {
      clearTimeout(later);
      gone.abort();
    },
  };
}
