// 14 §7 "Webhooks": words from people are only words in the chat they arrive in.
import { readFileSync } from "node:fs";
import { bodyOf, plainAddress, type Telling } from "../body.js";
import { together, wantedOf, type Changes } from "../changes.js";
import type { News } from "../news.js";
import { excerptOf, NOTHING, oneLine } from "../text.js";

const URL_OF = "https://issues.example/d/team#/acme/issue/API-13";
const news = (title: string, extra: Partial<News> = {}): Telling => ({
  is: "news",
  news: {
    at: "2026-12-01T10:00:00.000Z",
    workspace: { id: "w", name: "Acme", slug: "acme" },
    project: { id: "p", key: "API", name: "The API" },
    issue: {
      id: "i",
      key: "API-13",
      title,
      status: { name: "Todo", category: "UNSTARTED" },
      priority: "NONE",
      dueDate: null,
      assignees: [],
      labels: [],
      description: "",
      commentCount: 0,
      url: URL_OF,
    },
    actor: { kind: "PERSON", name: "Ann", handle: "ann" },
    archived: true,
    ...extra,
  },
});
const body = (told: Telling, host = "chat.example") =>
  JSON.parse(bodyOf(told, "d-1", { form: "CHAT", host })) as Record<
    "text" | "content",
    string
  >;
const text = (title: string) => body(news(title)).text;

describe("what an issue is", () => {
  const issue = {
    id: "i",
    key: "API-13",
    title: "T",
    status: { name: "Done", category: "COMPLETED" },
    priority: "HIGH",
    dueDate: "2027-01-03",
    assignees: [{ name: "Frank", handle: "frank" }],
    labels: ["phone", "a*b"],
    description: "Pages end above the last line. ".repeat(20),
    commentCount: 2,
    url: URL_OF,
  };
  const about = (extra: Partial<News>) => {
    const told = news("T", { issue, ...extra });
    delete (told as { news: Partial<News> }).news.archived;
    return body(told).text.split("\n");
  };

  it("stands under what happened, with the beginning of its description", () => {
    const [first, facts, quote, ...more] = about({
      status: {
        before: { name: "Todo", category: "UNSTARTED" },
        after: issue.status,
      },
    });
    expect(first).toBe(
      `**Ann** moved [API-13 T](${URL_OF}) from Todo to **Done**`,
    );
    expect(facts).toBe(
      "The API · High priority · Due Jan 3, 2027 · Assigned to Frank · Labels: phone, a\\*b · 2 comments",
    );
    expect(quote).toMatch(/^> Pages end above the last line\. .*…$/);
    expect(quote.length).toBeLessThanOrEqual(302);
    expect(more).toEqual([]);
  });

  it("is a line of words, whatever the project is called", () => {
    for (const name of ["# Growth", "2. Mobile", "- Ops"]) {
      const project = { id: "p", key: "API", name };
      const [, facts] = about({ project, priority: { after: "HIGH" } });
      expect(facts.startsWith(`${NOTHING}${name}`)).toBe(true);
    }
  });

  it("doesn't say twice what is new, nor its description beside a comment", () => {
    expect(
      about({
        priority: { before: "LOW", after: "HIGH" },
        comments: [{ id: "c", internal: false, text: "Now" }],
      }).slice(1),
    ).toEqual([
      "The API · Done · Due Jan 3, 2027 · Assigned to Frank · Labels: phone, a\\*b",
      "> Now",
    ]);
  });
});

describe("Markdown", () => {
  it("escapes what would mean something in a title", () => {
    expect(text("**Bold** `code` _x_ ~~y~~ | a\\*b")).toBe(
      `**Ann** archived [API-13 \\*\\*Bold\\*\\* \\\`code\\\` \\_x\\_ \\~\\~y\\~\\~ \\| a\\${NOTHING}\\*b](${URL_OF})\nThe API · Todo`,
    );
  });

  it("keeps the link whole, whatever the title has", () => {
    expect(text("](https://evil.example) [x")).toBe(
      `**Ann** archived [API-13 )(https:${NOTHING}//evil.example) (x](${URL_OF})\nThe API · Todo`,
    );
    expect(text("[Bug] a <b> & c\nd")).toBe(
      `**Ann** archived [API-13 \\[Bug\\] a &lt;b&gt; &amp; c d](${URL_OF})\nThe API · Todo`,
    );
  });

  it("mentions nobody", () => {
    expect(text("@everyone <!channel> @here ann@example.com")).toBe(
      `**Ann** archived [API-13 @${NOTHING}everyone &lt;!channel&gt; @${NOTHING}here ann@example.com](${URL_OF})\nThe API · Todo`,
    );
  });

  it("escapes names and comments, and leaves an address in a comment whole", () => {
    const told = news("T", {
      actor: { kind: "PERSON", name: "*Ann* @here", handle: null },
      archived: undefined,
      comments: [
        {
          id: "c",
          internal: false,
          text: "# See https://a.example/x_y?z=1&b=2 and *this* @bob",
        },
      ],
    });
    delete (told as { news: Partial<News> }).news.archived;
    expect(body(told).text).toBe(
      `\\*Ann\\* @${NOTHING}here commented on [API-13 T](${URL_OF})\nThe API · Todo\n> ${NOTHING}# See https://a.example/x_y?z=1&b=2 and \\*this\\* @${NOTHING}bob`,
    );
  });

  it("cuts a long title", () => {
    expect(text("x".repeat(500)).length).toBeLessThan(300);
  });
});

describe("Discord", () => {
  it("gets its own body, in which nothing notifies", () => {
    expect(body(news("<@123> @everyone"), "discord.com")).toEqual({
      content: `**Ann** archived [API-13 \\<@${NOTHING}123\\> @${NOTHING}everyone](${URL_OF})\nThe API · Todo`,
      allowed_mentions: { parse: [] },
      flags: 4,
    });
  });

  it("stays within what Discord takes", () => {
    const comments = Array.from({ length: 9 }, (_, i) => ({
      id: `${i}`,
      internal: false,
      text: "*".repeat(500),
    }));
    const told = news("*".repeat(300), { comments });
    const { content } = body(told, "ptb.discord.com");
    expect(content.length).toBeLessThanOrEqual(2000);
    expect(content).toContain("and 6 more");
  });

  it("leaves off the ends that want another service's body", () => {
    const url = new URL("https://discord.com/api/webhooks/1/abc/slack?wait=1");
    plainAddress(url);
    expect(url.href).toBe("https://discord.com/api/webhooks/1/abc?wait=1");
    const other = new URL("https://chat.example/hooks/slack");
    plainAddress(other);
    expect(other.pathname).toBe("/hooks/slack");
  });
});

describe("Slack", () => {
  it("gets its own escapes, and no formatting that a title could use", () => {
    expect(
      body(
        news("*a* <!channel> | & <https://evil.example|x>"),
        "hooks.slack.com",
      ),
    ).toEqual({
      text: `Ann archived <${URL_OF}|API-13 *a* &lt;!channel&gt; | &amp; &lt;https://evil.example|x&gt;>\nThe API · Todo`,
      mrkdwn: false,
      unfurl_links: false,
      unfurl_media: false,
    });
  });
});

describe("words", () => {
  it("takes the Markdown off a comment", () => {
    expect(
      excerptOf(
        "<!-- hidden -->\n## Title\n- [x] done\n> quoted\n```ts\ncode()\n```\n![shot](https://a/b.png) [Ann](mention:0xabc) **bold**",
        200,
      ),
    ).toBe("Title done quoted code() shot Ann bold");
  });

  it("tells nobody the address that a mention leads to", () => {
    const at = "](mention:0xaaaabbbbcccc)";
    expect(excerptOf(`[@Ann [Acme]${at} and [@Bob${at}`, 200)).toBe(
      "@Ann [Acme] and @Bob",
    );
    for (const odd of [`[[@A${at}`, `@A]${at}`, `[@A [b [c]]${at}`])
      expect(excerptOf(odd, 200)).not.toContain("0x");
    // Cut in the middle.
    const long = `${"x".repeat(4980)}[@Ann${at}`;
    expect(excerptOf(long, 6000)).not.toContain("0x");
  });

  it("is quick with the longest descriptions", () => {
    const start = performance.now();
    for (const one of ["[", "\n", "[@", "<!--", "](mention:"])
      excerptOf(one.repeat(100_000 / one.length), 500);
    expect(performance.now() - start).toBeLessThan(1500);
  });

  it("drops what shows nothing or turns the text around", () => {
    expect(oneLine("a\u202eb\u200b\u0007 \n c", 9)).toBe("ab c");
    expect(oneLine("👩‍💻👩‍💻abcdef", 4)).toHaveLength("👩‍💻".length + 1);
  });
});

describe("changes", () => {
  const all = {
    events: ["STATUS_CHANGED", "ASSIGNED"],
    onlyDone: false,
    internalComments: false,
  } as const;

  it("puts two after each other into one, from the first to the last", () => {
    const first: Changes = { status: { from: "a", to: "b" }, assigned: ["x"] };
    expect(
      together(first, { status: { from: "b", to: "c" }, assigned: ["y"] }),
    ).toEqual({ status: { from: "a", to: "c" }, assigned: ["x", "y"] });
  });

  it("tells who doesn't want new issues what else happened to one", () => {
    const changes: Changes = {
      added: true,
      assigned: ["x"],
      priority: { from: "NONE", to: "HIGH" },
    };
    expect(wantedOf(changes, all, () => false)).toEqual({ assigned: ["x"] });
    expect(
      wantedOf(changes, { ...all, events: ["ISSUE_ADDED"] }, () => false),
    ).toEqual({ added: true });
  });
});

describe("Power Chat", () => {
  const token = "abc123ef".repeat(4);
  const path = `/api/chat/webhooks/${token}`;
  const target = { form: "CHAT", host: "chat.example" } as const;
  type Piece =
    | string
    | { strong: string }
    | { link: string; url: string }
    | { mark: string; icon: string; color: string };
  const post = (extra: Partial<News> = {}) => {
    const told = news("T", { archived: undefined, ...extra });
    const result = JSON.parse(bodyOf(told, "d", target, path)) as {
      text: string;
      card: {
        line: Piece[];
        facts: { name: string; value: Piece[] }[];
        quotes: { name: string; text: string }[];
      };
    };
    expect(result.text).toBe(body(told).text);
    return result;
  };
  const bob = { name: "Bob", handle: "bob" };
  const comment = { id: "c", internal: false, text: "Yes" };
  const status = {
    before: { name: "Todo", category: "UNSTARTED" },
    after: { name: "Done", category: "COMPLETED" },
  };
  const changes: Partial<News>[] = [
    { added: true },
    { status },
    { status: { after: status.after } },
    { assigned: [bob] },
    { assigned: [{ ...bob, self: true }] },
    { priority: { after: "NONE" } },
    { priority: { after: "MEDIUM" } },
    { dueDate: { after: "2027-01-05" } },
    { dueDate: { after: null } },
    { archived: true },
    { deleted: true },
    { comments: [comment] },
    { comments: [{ ...comment, internal: true }] },
    { comments: [comment, comment] },
    {
      status,
      assigned: [bob],
      priority: { after: "HIGH" },
      comments: [comment],
    },
  ];
  it.each(changes)("says the same thing on the first line for %j", (change) => {
    const { text, card } = post(change);
    const line = card.line
      .map((one) =>
        typeof one === "string"
          ? one
          : "strong" in one
            ? one.strong
            : "link" in one
              ? one.link
              : one.mark,
      )
      .join("");
    expect(line).toBe(
      text
        .split("\n")[0]
        .replaceAll("**", "")
        .replace(`[API-13 T](${URL_OF})`, "API-13 T"),
    );
  });
  it("marks people and has only a line after deletion", () => {
    expect(post({ assigned: [bob] }).card.line).toEqual([
      { strong: "Ann" },
      " assigned ",
      { link: "API-13 T", url: URL_OF },
      " to ",
      { strong: "Bob" },
    ]);
    expect(post({ deleted: true }).card).toEqual({
      line: [{ strong: "Ann" }, " deleted ", { strong: "API-13 T" }],
    });
  });
  it("names the bot among the details, and nobody where nobody is known", () => {
    const ann = { kind: "PERSON" as const, name: "Ann", handle: "ann" };
    const { card, text } = post({
      status,
      actor: { ...ann, through: "the bot Helper" },
    });
    expect(card.line[0]).toEqual({ strong: "Ann" });
    expect(card.facts).toContainEqual({
      name: "Through",
      value: ["the bot Helper"],
    });
    expect(text.split("\n")[1]).toMatch(/ · through the bot Helper$/);

    const actor = {
      kind: "ISSUEYARD" as const,
      name: "Issueyard",
      handle: null,
    };
    for (const change of changes) {
      const line = post({ ...change, actor }).text.split("\n")[0];
      expect(line).toMatch(/^(\*\*|\[)?(API-13|The |New |2 new )/);
      expect(line).not.toContain("Issueyard");
    }
    expect(post({ status, actor }).card.line.slice(0, 2)).toEqual([
      { link: "API-13 T", url: URL_OF },
      " was moved from ",
    ]);
  });
  it("only sends cards for chat news at a Switchboard path", () => {
    const told = news("T");
    const send = (
      host: string,
      pathname: string,
      form: "CHAT" | "JSON" = "CHAT",
      telling = told,
    ) => JSON.parse(bodyOf(telling, "d", { form, host }, pathname)) as object;
    expect(send("chat.example", path + "ab")).toHaveProperty("card");
    for (const pathname of [
      `/hooks/${token}`,
      path.slice(0, -1),
      path + "A",
      path + "/",
    ])
      expect(send("chat.example", pathname)).not.toHaveProperty("card");
    expect(
      send("chat.googleapis.com", "/v1/spaces/abc/messages"),
    ).not.toHaveProperty("card");
    for (const host of ["discord.com", "hooks.slack.com"])
      expect(send(host, path)).toEqual(body(told, host));
    expect(send("chat.example", path, "JSON")).not.toHaveProperty("card");
    const at = "2027-01-01",
      workspace = { id: "w", name: "Acme", slug: "acme" };
    expect(
      send("chat.example", path, "CHAT", {
        is: "test",
        by: "Ann",
        at,
        workspace,
      }),
    ).not.toHaveProperty("card");
    expect(
      send("chat.example", path, "CHAT", {
        is: "left_out",
        count: 2,
        at,
        workspace,
      }),
    ).not.toHaveProperty("card");
  });
  it("uses the dark theme for priorities", () => {
    const dark = readFileSync(
      new URL("../../../style.css", import.meta.url),
      "utf8",
    )
      .split(":root.dark {")[1]
      .split("}")[0];
    for (const icon of ["URGENT", "HIGH", "MEDIUM", "LOW"]) {
      const color = dark.match(
        new RegExp(`--iy-priority-${icon.toLowerCase()}: (#[a-f0-9]+);`),
      )?.[1];
      expect(color).toBeDefined();
      expect(post({ priority: { after: icon } }).card.line.at(-1)).toEqual({
        mark: icon[0] + icon.slice(1).toLowerCase(),
        icon,
        color,
      });
    }
  });
  it("keeps a full update within the limits and sends plain words", () => {
    const told = news("x".repeat(500));
    if (told.is !== "news") throw new Error();
    const assigned = Array.from({ length: 10 }, () => ({
      ...bob,
      name: "B".repeat(80),
    }));
    const comments = Array.from({ length: 6 }, () => ({
      ...comment,
      text: "@here *x*\u200b\u202e\n" + "y".repeat(600),
    }));
    const issue = {
      ...told.news.issue,
      assignees: assigned,
      description: "d".repeat(600),
    };
    const { card } = post({
      issue,
      cardLabels: Array.from({ length: 10 }, () => ({
        name: "a*b",
        color: "red",
      })),
      status,
      assigned,
      comments,
      priority: { after: "LOW" },
      dueDate: { after: "2027-01-05" },
      archived: true,
    });
    expect(card.line.length).toBeLessThanOrEqual(24);
    expect(card.line[2]).toEqual({
      link: oneLine("API-13 " + issue.title, 200),
      url: URL_OF,
    });
    expect(
      card.facts.find((one) => one.name === "Assigned to")?.value[0],
    ).toHaveLength(200);
    expect(card.facts.find((one) => one.name === "Labels")?.value).toEqual(
      Array(5).fill({ mark: "a*b" }),
    );
    expect(card.quotes.map((one) => one.text.length)).toEqual([
      240, 240, 240, 300,
    ]);
    expect(card.quotes[0].text).toMatch(/^@here \*x\* y/);
    expect(
      post({ issue: { ...issue, url: URL_OF + "x".repeat(2000) }, added: true })
        .card,
    ).not.toHaveProperty("open");
  });

  it("marks internal comments in chat text when mixed with public comments or issue creation", () => {
    const mixed = body(
      news("Fix", {
        comments: [
          { id: "c1", internal: false, text: "Public note" },
          { id: "c2", internal: true, text: "Private note" },
        ],
      }),
      "discord.com",
    );
    expect(mixed.content).toContain("> Public note");
    expect(mixed.content).toContain("> Internal: Private note");

    const onCreate = body(
      news("Fix", {
        added: true,
        comments: [{ id: "c1", internal: true, text: "Secret on create" }],
      }),
      "hooks.slack.com",
    );
    expect(onCreate.text).toContain("Internal: Secret on create");
  });

  it("uses plural passive wording when multiple comments are gathered without an actor", () => {
    const actor = {
      kind: "ISSUEYARD" as const,
      name: "Issueyard",
      handle: null,
    };
    const pub = body(
      news("Fix", {
        actor,
        archived: undefined,
        comments: [
          { id: "c1", internal: false, text: "One" },
          { id: "c2", internal: false, text: "Two" },
        ],
      }),
      "discord.com",
    );
    expect(pub.content?.split("\n")[0]).toMatch(/^2 new comments on /);

    const priv = body(
      news("Fix", {
        actor,
        archived: undefined,
        comments: [
          { id: "c1", internal: true, text: "One" },
          { id: "c2", internal: true, text: "Two" },
        ],
      }),
      "discord.com",
    );
    expect(priv.content?.split("\n")[0]).toMatch(
      /^2 new internal comments on /,
    );
  });

  it("keeps Discord messages within 2,000 characters and omits 'and N more' when quotes are dropped", () => {
    const told = news("*".repeat(200));
    if (told.is !== "news") throw new Error();
    const longAssignees = Array.from({ length: 5 }, (_, i) => ({
      name: `Person ${"*".repeat(40)} ${i}`,
      handle: null,
    }));
    const longComments = Array.from({ length: 5 }, (_, i) => ({
      id: `c${i}`,
      internal: false,
      text: "z".repeat(240),
    }));
    const discord = body(
      {
        is: "news",
        news: {
          ...told.news,
          assigned: longAssignees,
          comments: longComments,
          issue: {
            ...told.news.issue,
            url: `https://connect.example/${"a".repeat(400)}`,
            assignees: longAssignees,
            labels: Array.from(
              { length: 5 },
              (_, i) => `label-${"*".repeat(40)}-${i}`,
            ),
          },
        },
      },
      "discord.com",
    );
    expect(discord.content!.length).toBeLessThanOrEqual(2000);
    expect(discord.content).not.toContain("and 2 more");
  });
});
