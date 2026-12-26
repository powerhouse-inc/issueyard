import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { homeUrl } from "./home-url.js";

describe("the address a workspace names as its owner", () => {
  beforeEach(() => {
    vi.stubEnv("ISSUEYARD_HOME_URL", "");
    vi.stubEnv("PUBLIC_URL", "");
  });
  afterEach(() => vi.unstubAllEnvs());

  it("is the one set for Issueyard", () => {
    vi.stubEnv("ISSUEYARD_HOME_URL", " https://home.example.com ");
    vi.stubEnv("PUBLIC_URL", "https://other.example.com");
    expect(homeUrl("home.example.com")).toBe("https://home.example.com");
  });

  it("is else the public one, without a slash at the end", () => {
    vi.stubEnv("PUBLIC_URL", "https://home.example.com/");
    expect(homeUrl("home.example.com")).toBe("https://home.example.com");
  });

  it("is else the host of the request", () => {
    expect(homeUrl("localhost:4001")).toBe("http://localhost:4001");
    expect(homeUrl(undefined)).toBe("");
  });
});
