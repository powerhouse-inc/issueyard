/**
 * A picture in the viewer. It zooms by itself: with two fingers, a double tap,
 * the wheel, a click and keys, and never the page around it (picture-stage.ts).
 */
import {
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  useState,
  type Ref,
} from "react";
import { cn } from "../../lib/utils.js";
import { runStage, STEP, type Drawn } from "../picture-stage.js";
import { useRoom } from "../use-room.js";
import { deepest, fitWhole, turned, type Size } from "../zoom.js";

/** How close one is, for the buttons: `percent` counts from the picture's own size. */
export type PictureZoom = {
  percent: number;
  closer: boolean;
  further: boolean;
};
export type PictureHandle = {
  zoomBy: (by: number) => void;
  whole: () => void;
  key: (name: string) => boolean;
  /** The picture as it is drawn, to copy it. */
  image: () => HTMLImageElement | null;
};
export { STEP };

/** What stays free around a picture, in pixels. */
const FRAME = 16;

export function Picture(props: {
  handle: Ref<PictureHandle>;
  url: string;
  name: string;
  isDrawing: boolean;
  /** By how many degrees someone turned it. */
  turn: number;
  /** There are other files to swipe to. */
  several: boolean;
  onStep: (by: 1 | -1) => void;
  onClose: () => void;
  onZoom: (zoom: PictureZoom) => void;
  onFail: () => void;
}) {
  const { url, name, turn, several, onFail } = props;
  const view = useRef<HTMLDivElement>(null);
  const surface = useRef<HTMLDivElement>(null);
  const image = useRef<HTMLImageElement>(null);
  const [found, setFound] = useState<{ url: string; size: Size }>();
  const size = found?.url === url ? found.size : undefined;
  const area = useRoom(view);
  const room = {
    width: Math.max(1, area.width - 2 * FRAME),
    height: Math.max(1, area.height - 2 * FRAME),
  };
  const [zoom, setZoom] = useState(1);

  const own = size ?? room;
  const picture = turned(own, turn);
  // A drawing is sharp at any size; a photo isn't shown larger than it is.
  const shown = fitWhole(picture, room, props.isDrawing ? 20 : 1);
  const flat = turn % 180 === 0 ? shown : turned(shown, 90);
  const scene = {
    ...{ picture, shown, room, screen: area },
    ...{ before: several, after: several },
  };

  const stage = useRef<ReturnType<typeof runStage>>(null);
  const drawn = useRef<Drawn>(null);
  useLayoutEffect(() => {
    drawn.current = {
      scene,
      onClose: props.onClose,
      onGo: props.onStep,
      onZoom: setZoom,
    };
  });
  useLayoutEffect(() => {
    if (!view.current || !surface.current) return;
    const running = runStage(
      view.current,
      surface.current,
      () => drawn.current!,
    );
    stage.current = running;
    return () => running.end();
  }, []);
  useLayoutEffect(() => stage.current?.begin(), [url]);
  useLayoutEffect(
    () => stage.current?.settle(),
    [area.width, area.height, shown.width, shown.height],
  );
  const { onZoom } = props;
  const percent = Math.round((zoom * shown.width * 100) / picture.width);
  const closer = zoom < deepest(scene);
  useLayoutEffect(() => {
    onZoom({ percent, closer, further: zoom > 1 });
  }, [onZoom, percent, closer, zoom]);
  useImperativeHandle(props.handle, () => ({
    zoomBy: (by) => stage.current?.zoomBy(by),
    whole: () => stage.current?.zoomTo(1),
    key: (name) => stage.current?.key(name) ?? false,
    image: () => image.current,
  }));

  return (
    <div
      ref={view}
      data-picture-stage=""
      className="iy-picture absolute inset-0 overflow-hidden select-none"
    >
      <div ref={surface} className="absolute inset-0 touch-none">
        <div
          data-track=""
          className="absolute inset-0 flex items-center justify-center"
        >
          <img
            ref={image}
            data-shown=""
            src={url}
            alt={name}
            draggable={false}
            onLoad={({ currentTarget: { naturalWidth, naturalHeight } }) =>
              // Firefox gives a drawing without a size none.
              setFound({
                url,
                size: {
                  width: naturalWidth || 600,
                  height: naturalHeight || 600,
                },
              })
            }
            onError={onFail}
            className={cn(
              "iy-checkers max-w-none shrink-0 rounded-sm",
              zoom > 1
                ? "cursor-grab active:cursor-grabbing"
                : "cursor-zoom-in",
              !size && "opacity-0",
            )}
            style={{
              width: flat.width,
              height: flat.height,
              transform: `translate(var(--iy-picture-x), var(--iy-picture-y)) scale(var(--iy-picture-zoom)) rotate(${turn}deg)`,
            }}
          />
        </div>
      </div>
    </div>
  );
}
