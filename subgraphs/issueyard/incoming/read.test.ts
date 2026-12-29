import { describe, expect, it } from "vitest";
import { parseMentions } from "../../../packages/notify/src/index.js";
import { MOST_ALERTS, read, Unreadable } from "./read.js";
import { outsideLine, outsideText } from "./text.js";

const json = (body: unknown) => read(JSON.stringify(body), "application/json");
const problemOf = (run: () => unknown) => {
  try {
    run();
  } catch (error) {
    if (error instanceof Unreadable) return [error.status, error.message];
    throw error;
  }
  return undefined;
};

describe("Issueyard's own form", () => {
  it("takes every field", () => {
    expect(
      json({
        title: " Disk\n full ",
        description: "On `db1`",
        link: "https://status.example/a b",
        id: 12,
        state: "Firing",
        priority: "Critical",
        labels: ["Bug", " ops "],
      }),
    ).toEqual([
      {
        title: "Disk full",
        description: "On `db1`\n\n<https://status.example/a%20b>",
        id: "12",
        state: "open",
        comment: null,
        priority: "URGENT",
        labels: ["Bug", "ops"],
      },
    ]);
  });

  it("needs no title for what is there already", () => {
    expect(json({ id: "a", state: "ok" })[0]).toMatchObject({
      title: null,
      state: "solved",
    });
    expect(json({ id: "a", comment: "Still slow" })[0]).toMatchObject({
      title: null,
      state: null,
      comment: "Still slow",
    });
    expect(json({ id: "a", state: "open" })[0]).toMatchObject({
      title: null,
      state: "open",
    });
    expect(problemOf(() => json({ id: "a" }))).toEqual([
      422,
      'It needs a "title".',
    ]);
  });

  it("takes a status, too, if it says whether it is solved", () => {
    const stateOf = (more: object) => json({ id: "a", title: "x", ...more })[0];
    expect(stateOf({ status: "Resolved" })).toMatchObject({ state: "solved" });
    expect(stateOf({ status: 500 })).toMatchObject({ state: null });
    expect(stateOf({ status: "constructor" })).toMatchObject({ state: null });
    expect(stateOf({ state: "open", status: "ok" })).toMatchObject({
      state: "open",
    });
  });

  it("says what it can't read", () => {
    expect(problemOf(() => json({ title: "x", state: "maybe" }))?.[0]).toBe(
      422,
    );
    expect(problemOf(() => json([]))?.[0]).toBe(422);
    expect(problemOf(() => json({ action: "opened" }))?.[0]).toBe(422);
    expect(problemOf(() => read("{", "application/json"))?.[0]).toBe(400);
    expect(problemOf(() => read("x", "multipart/form-data"))?.[0]).toBe(415);
    expect(problemOf(() => read(" \n"))?.[0]).toBe(422);
  });

  it("leaves out a link that isn't one of the web, and who signs in with it", () => {
    for (const link of ["javascript:alert(1)", "data:text/html,x", "/a", "x"])
      expect(json({ title: "a", link })[0].description).toBe("");
    expect(
      json({ title: "a", link: "https://me:pw@a.example/@bob" })[0].description,
    ).toBe("<https://a.example/%40bob>");
  });
});

describe("a chat message, and plain text", () => {
  it("have the first line as the title", () => {
    expect(json({ text: "Build failed\nOn main" })[0]).toMatchObject({
      title: "Build failed",
      description: "On main",
      id: null,
    });
    expect(json({ content: "Build failed" })[0]).toMatchObject({
      title: "Build failed",
      description: "",
    });
    expect(read("Build failed\n\nOn main")[0]).toMatchObject({
      title: "Build failed",
      description: "On main",
    });
  });

  it("keep all of a first line that has more in it than a title", () => {
    expect(
      json({ text: "**Deploy** of <https://a.example/1|build 1> failed" })[0],
    ).toMatchObject({
      title: "Deploy of build 1 failed",
      description: "**Deploy** of [build 1](https://a.example/1) failed",
    });
    const long = "word ".repeat(100).trim();
    const [item] = read(long);
    expect(item.title).toHaveLength(200);
    expect(item.description).toBe(long);
  });

  it("read the card of a message without words", () => {
    expect(
      json({
        content: "",
        embeds: [{ title: "Down", description: "For 5 minutes" }],
      })[0],
    ).toMatchObject({ title: "Down", description: "For 5 minutes" });
    expect(
      json({
        attachments: [{ fallback: "Down", title_link: "https://a.example/" }],
      })[0],
    ).toMatchObject({ title: "Down", description: "https://a.example/" });
  });

  it("come as curl sends them when it is told nothing", () => {
    const form = "application/x-www-form-urlencoded";
    expect(read("Disk full", form)[0].title).toBe("Disk full");
    expect(read('{"title":"Disk full"}', form)[0].title).toBe("Disk full");
    expect(read("text=Disk+full%0Aon+db1", form)[0]).toMatchObject({
      title: "Disk full",
      description: "on db1",
    });
    expect(
      read(`payload=${encodeURIComponent('{"text":"Disk full"}')}`, form)[0]
        .title,
    ).toBe("Disk full");
  });
});

describe("the alerts of Prometheus and Grafana", () => {
  const alert = {
    status: "firing",
    labels: { alertname: "HighLatency", severity: "critical", instance: "a:1" },
    annotations: { summary: "Slow answers", description: "Over 2 s" },
    startsAt: "2026-12-01T10:00:00Z",
    generatorURL: "https://prometheus.example/graph",
    fingerprint: "abc123",
  };
  const group = (...alerts: object[]) => ({
    version: "4",
    status: "firing",
    title: "[FIRING:1] HighLatency",
    alerts,
  });

  it("are one item each, with the id they give and whether they are over", () => {
    const [first, second] = json(
      group(alert, { ...alert, status: "resolved", fingerprint: "def" }),
    );
    expect(first).toEqual({
      title: "HighLatency: Slow answers",
      description:
        "Over 2 s\n\n- alertname: HighLatency\n- instance: a:1\n- severity: critical\n\n<https://prometheus.example/graph>",
      id: "abc123",
      state: "open",
      comment: null,
      priority: "URGENT",
      labels: [],
    });
    expect(second).toMatchObject({ id: "def", state: "solved" });
  });

  it("have the same id by their labels when none is given", () => {
    const { fingerprint: _, ...bare } = alert;
    const turned = {
      ...bare,
      labels: {
        instance: "a:1",
        severity: "critical",
        alertname: "HighLatency",
      },
    };
    expect(json(group(bare))[0].id).toMatch(/^[0-9a-f]{64}$/);
    expect(json(group(turned))[0].id).toBe(json(group(bare))[0].id);
  });

  it("are only so many at once", () => {
    const many = Array.from({ length: MOST_ALERTS + 1 }, () => alert);
    expect(problemOf(() => json(group(...many)))?.[0]).toBe(422);
    expect(problemOf(() => json(group()))?.[0]).toBe(422);
  });
});

describe("words from outside", () => {
  it("mention nobody, however they are written", () => {
    const address = `0x${"a".repeat(40)}`;
    for (const text of [
      "@bob look",
      `see @${address}`,
      `[Bob](mention:${address})`,
      "[Agent](mention:agent:abc)",
      "`a` @bob `b`",
      "```\ncode\n```\n@bob",
      "https://a.example/@bob",
    ])
      expect(parseMentions(outsideText(text, 1000)), text).toEqual([]);
    expect(outsideText("ann@example.com and `npm i @a/b`", 1000)).toBe(
      "ann@example.com and `npm i @a/b`",
    );
  });

  it("mention nobody where the cut leaves code open", () => {
    const text = `\`${"a".repeat(20)} @bob ${"b".repeat(40)}\``;
    const kept = outsideText(text, 40);
    expect(kept).toContain("bob");
    expect(parseMentions(kept)).toEqual([]);
  });

  it("take no longer than they are long", () => {
    const most = 250_000;
    const fence = "`".repeat(most / 2);
    for (const text of [
      "[".repeat(most),
      "![a](".repeat(most / 5),
      `x${fence}${"a".repeat(most / 2)}`,
      "> # a ".repeat(most / 6),
    ])
      for (const body of [
        text,
        JSON.stringify({ text }),
        JSON.stringify({ title: "a", description: text }),
        JSON.stringify({ id: "a", comment: text }),
      ]) {
        const start = performance.now();
        const [item] = read(body, "application/octet-stream");
        parseMentions(item.description);
        expect(performance.now() - start, body.slice(0, 30)).toBeLessThan(1500);
      }
  });

  it("hide nothing", () => {
    const hidden = "a\u202Eb\u200Bc\u{E0041}d\u0007e\uFEFFf\u2066g";
    expect(outsideText(hidden, 100)).toBe("abcdefg");
    expect(outsideLine(`${hidden}\n\th`, 100)).toBe("abcdefg h");
    expect(outsideText("one\r\ntwo\tthree", 100)).toBe("one\ntwo\tthree");
  });

  it("end at a whole letter", () => {
    expect(outsideLine("ab😀cd", 4)).toBe("ab…");
    expect(outsideLine("abcd", 4)).toBe("abcd");
  });
});

it("doesn't take Issueyard's own news", () => {
  expect(
    problemOf(() =>
      json({
        event: "issue.added",
        delivery: "1",
        workspace: { id: "w" },
        issue: { title: "a" },
      }),
    ),
  ).toEqual([
    422,
    "This is Issueyard's own news. It would go round in circles.",
  ]);
});

it("keeps state, priority, labels, comment and link alongside text", () => {
  expect(
    json({
      id: "run-1",
      text: "Tests passed",
      state: "solved",
      priority: "high",
      labels: ["ops"],
      comment: "All green",
      link: "https://ci.example/1",
    }),
  ).toEqual([
    {
      title: "Tests passed",
      description: "<https://ci.example/1>",
      id: "run-1",
      state: "solved",
      comment: "All green",
      priority: "HIGH",
      labels: ["ops"],
    },
  ]);
});

it("reads form-encoded id with state or comment without a title", () => {
  const form = "application/x-www-form-urlencoded";
  expect(read("id=run-42&state=solved", form)).toEqual([
    {
      title: null,
      description: "",
      id: "run-42",
      state: "solved",
      comment: null,
      priority: null,
      labels: [],
    },
  ]);
  expect(read("id=run-42&comment=All+green", form)).toEqual([
    {
      title: null,
      description: "",
      id: "run-42",
      state: null,
      comment: "All green",
      priority: null,
      labels: [],
    },
  ]);
});
