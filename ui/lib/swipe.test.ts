// @vitest-environment happy-dom
import { followFinger, maySwipe, type Side } from "./swipe.js";

/** Moves a finger through points `[x, y, ms]` and lists the swipes seen. */
function swipesOf(...points: Array<[number, number, number]>): Side[] {
  const finger = followFinger();
  const [[x, y, at], ...moves] = points;
  finger.start(x, y, at);
  return moves.flatMap(([mx, my, mt]) => finger.move(mx, my, mt) ?? []);
}

describe("a finger", () => {
  it("swipes to either side, once per touch", () => {
    expect(swipesOf([20, 300, 0], [60, 304, 30], [120, 310, 60])).toEqual([
      "right",
    ]);
    expect(swipesOf([300, 300, 0], [260, 296, 30], [200, 290, 60])).toEqual([
      "left",
    ]);
    expect(
      swipesOf([20, 300, 0], [120, 300, 40], [220, 300, 80], [20, 300, 160]),
    ).toEqual(["right"]);
  });

  it("is known to go sideways from the first a phone's browser tells of it", () => {
    // Let pass, the browser's own scroll would eat the tap after the swipe.
    const finger = followFinger();
    finger.start(20, 300, 0);
    finger.move(29, 298, 16);
    expect(finger.side()).toBe("right");
    // At a slant it isn't sure yet, and may still turn into a scroll.
    finger.start(20, 300, 0);
    finger.move(29, 292, 16);
    expect([finger.side(), finger.leans()]).toEqual([null, "right"]);
    finger.move(31, 270, 32);
    expect([finger.side(), finger.leans()]).toEqual([null, null]);
    finger.start(20, 300, 0);
    finger.move(22, 309, 16);
    expect(finger.side()).toBeNull();
  });

  it("may be slow, once it has begun", () => {
    expect(
      swipesOf([20, 300, 0], [40, 300, 200], [60, 300, 700], [90, 300, 1200]),
    ).toEqual(["right"]);
  });

  it("scrolls, also when it drifts sideways later", () => {
    expect(swipesOf([100, 300, 0], [104, 260, 30], [108, 100, 90])).toEqual([]);
    expect(swipesOf([100, 300, 0], [104, 270, 30], [240, 268, 90])).toEqual([]);
    expect(swipesOf([100, 300, 0], [130, 330, 30], [200, 400, 90])).toEqual([]);
  });

  it("does nothing when it trembles in a tap or was held first", () => {
    expect(swipesOf([100, 300, 0], [106, 303, 40], [98, 299, 80])).toEqual([]);
    expect(swipesOf([100, 300, 0], [102, 300, 480], [220, 300, 560])).toEqual(
      [],
    );
  });

  it("goes to a side from its first step until it is lifted", () => {
    const finger = followFinger();
    finger.start(20, 300, 0);
    finger.move(26, 302, 10);
    expect(finger.side()).toBeNull();
    finger.move(44, 306, 20);
    expect(finger.side()).toBe("right");
    expect(finger.move(120, 330, 40)).toBe("right");
    // It has swiped, and is still down.
    expect(finger.move(200, 380, 60)).toBeNull();
    expect(finger.side()).toBe("right");
    finger.stop();
    expect(finger.side()).toBeNull();
    expect(finger.move(400, 380, 80)).toBeNull();
  });

  it("tracks offset until release when following the finger", () => {
    const finger = followFinger({ untilRelease: true });
    finger.start(20, 300, 0);
    expect(finger.move(26, 302, 10)).toBeNull();
    expect(finger.offset()).toBe(0);
    expect(finger.move(50, 304, 20)).toBeNull();
    expect(finger.side()).toBe("right");
    expect(finger.offset()).toBe(30);
    // Past DISTANCE it keeps following instead of firing mid-gesture.
    expect(finger.move(120, 310, 40)).toBeNull();
    expect(finger.offset()).toBe(100);
    expect(finger.release()).toBe("right");
    expect(finger.offset()).toBe(0);
    expect(finger.side()).toBeNull();

    // Pulling back under the threshold cancels the swipe on release.
    finger.start(20, 300, 0);
    finger.move(120, 302, 20);
    finger.move(50, 304, 40);
    expect(finger.offset()).toBe(30);
    expect(finger.release()).toBeNull();

    // Vertical scroll or hold never tracks an offset.
    finger.start(100, 300, 0);
    finger.move(104, 260, 20);
    finger.move(220, 260, 40);
    expect(finger.offset()).toBe(0);
    expect(finger.release()).toBeNull();
  });
});

describe("what comes before a swipe", () => {
  afterEach(() => {
    document.getSelection()?.removeAllRanges();
    document.body.innerHTML = "";
    vi.restoreAllMocks();
  });

  /** Whether the element `#on` may be swiped in `html`, to either side. */
  function may(html: string, prepare?: (on: HTMLElement) => void) {
    document.body.innerHTML = `<main>${html}</main>`;
    const area = document.querySelector("main")!;
    const on = document.querySelector<HTMLElement>("#on")!;
    prepare?.(on);
    return {
      left: maySwipe(on, area, "left"),
      right: maySwipe(on, area, "right"),
    };
  }
  const both = { left: true, right: true };
  const none = { left: false, right: false };

  it("is nothing on plain text, a link or a button", () => {
    expect(may("<p id=on>Text</p>")).toEqual(both);
    expect(may("<a href='#/x'><span id=on>Issue</span></a>")).toEqual(both);
    expect(may("<button id=on>Open</button>")).toEqual(both);
  });

  it("is a board that still scrolls that way", () => {
    const board = (scrollLeft: number) =>
      may("<div id=board style='overflow-x:auto'><p id=on></p></div>", () => {
        const element = document.querySelector("#board")!;
        for (const [name, value] of Object.entries({
          scrollLeft,
          scrollWidth: 1000,
          clientWidth: 390,
        }))
          Object.defineProperty(element, name, { value });
      });
    expect(board(0)).toEqual({ left: false, right: true });
    expect(board(200)).toEqual(none);
    expect(board(610)).toEqual({ left: true, right: false });
  });

  it("is a field, a slider, a menu, or a dialog such as the issue panel", () => {
    expect(may("<input id=on>")).toEqual(none);
    expect(may("<textarea id=on></textarea>")).toEqual(none);
    expect(may("<div role=slider><i id=on></i></div>")).toEqual(none);
    expect(may("<div role=menu><i id=on></i></div>")).toEqual(none);
    expect(
      may("<div role=dialog aria-modal=false><p id=on></p></div>"),
    ).toEqual(none);
  });

  it("is not the dialog that is swiped itself, as the sidebar is one", () => {
    document.body.innerHTML = "<div role=dialog><p id=on></p></div>";
    const drawer = document.querySelector("[role=dialog]")!;
    expect(maySwipe(document.querySelector("#on")!, drawer, "left")).toBe(true);
  });

  it("is an open dialog, wherever the finger is", () => {
    expect(may("<p id=on></p><div role=dialog aria-modal=true></div>")).toEqual(
      none,
    );
  });

  it("is an editor while someone writes in it", () => {
    const editor = "<div contenteditable=true tabindex=0><p id=on>Hi</p></div>";
    expect(may(editor)).toEqual(both);
    expect(may(editor, (on) => on.parentElement!.focus())).toEqual(none);
  });

  it("is selected text", () => {
    expect(
      may("<p id=on>Some words</p>", (on) =>
        document.getSelection()!.selectAllChildren(on),
      ),
    ).toEqual(none);
  });

  it("is what a finger drags: a timeline's bar, and a card where cards drag", () => {
    expect(may("<div style='touch-action:none'><i id=on></i></div>")).toEqual(
      none,
    );
    const card = "<div aria-roledescription=draggable><p id=on></p></div>";
    const width = (wide: boolean) =>
      vi
        .spyOn(window, "matchMedia")
        .mockReturnValue({ matches: wide } as MediaQueryList);
    width(false);
    expect(may(card)).toEqual(both);
    width(true);
    expect(may(card)).toEqual(none);
    expect(may(card.replace("<div", "<div aria-disabled=true"))).toEqual(both);
  });
});
