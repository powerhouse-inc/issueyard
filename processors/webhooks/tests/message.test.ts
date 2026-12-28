// 14 §7 "Webhooks": words from people are only words in the chat they arrive in.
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
