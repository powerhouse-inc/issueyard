// @vitest-environment happy-dom
import { cleanup, fireEvent, render, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PersonPicture, PicturesProvider } from "./person-picture.js";

const ANN = `0x${"a".repeat(40)}`;
const BOB = `0x${"b".repeat(40)}`;
const PICTURE = "https://pictures.example/ann.png";

vi.mock("@powerhousedao/reactor-browser", () => ({
  useRenown: () => undefined,
  useRenownUrl: () => "https://renown.example",
}));

/** A picture that loads at once. */
class Loaded {
  onload: (() => void) | undefined;
  set src(_: string) {
    queueMicrotask(() => this.onload?.());
  }
}

let asked: string[][];
beforeEach(() => {
  asked = [];
  vi.stubGlobal("Image", Loaded);
  vi.stubGlobal("fetch", (url: string, init?: RequestInit) => {
    if (url.endsWith("/api/switchboard"))
      return Promise.resolve(
        Response.json({ endpoint: "https://sb.example/graphql" }),
      );
    const { variables } = JSON.parse(init!.body as string) as {
      variables: { input: { ethAddresses: string[] } };
    };
    asked.push(variables.input.ethAddresses);
    return Promise.resolve(
      Response.json({
        data: { renownUsers: [{ ethAddress: ANN, userImage: PICTURE }] },
      }),
    );
  });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const pictures = (at: HTMLElement) =>
  [...at.querySelectorAll("img")].map((image) => image.src);

describe("PersonPicture", () => {
  it("shows the picture from Renown, and a drawn one for whoever has none", async () => {
    const { container } = render(
      <PicturesProvider>
        <PersonPicture seed={ANN.toUpperCase().replace("X", "x")} />
        <PersonPicture seed={BOB} />
        <PersonPicture seed="gh:octocat" />
      </PicturesProvider>,
    );
    expect(container.querySelectorAll("[data-identicon]")).toHaveLength(3);
    await waitFor(() => expect(pictures(container)).toEqual([PICTURE]));
    expect(container.querySelectorAll("[data-identicon]")).toHaveLength(2);
    // Together, and never about somebody who has no address.
    expect(asked).toEqual([[ANN, BOB]]);
  });

  it("draws one again for a picture that is gone", () => {
    const { container } = render(
      <PersonPicture seed={BOB} picture="https://pictures.example/gone.png" />,
    );
    fireEvent.error(container.querySelector("img")!);
    expect(pictures(container)).toEqual([]);
    expect(container.querySelectorAll("[data-identicon]")).toHaveLength(1);
  });

  it("shows the one in their profile here while Renown has none", () => {
    const { container } = render(
      <PersonPicture seed={BOB} picture="https://pictures.example/bob.png" />,
    );
    expect(pictures(container)).toEqual(["https://pictures.example/bob.png"]);
  });
});
