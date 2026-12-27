// @vitest-environment happy-dom
// On a phone style.css makes a bar of Connect's apps, which comes with the
// sidebar. Connect says nowhere how its own sidebar is built, so this looks at
// that of the installed version: when it fails after an update, the bar needs
// another look on a phone.
import { ConnectSidebar } from "@powerhousedao/design-system/connect";
import { render } from "@testing-library/react";
import { expect, it } from "vitest";

it("finds Connect's apps, and the name of the open one, in its sidebar", () => {
  const { container } = render(
    <ConnectSidebar
      address={undefined}
      onClickSettings={undefined}
      onLogin={undefined}
      onDisconnect={undefined}
      // From 6.3.17 on some have it as a row above the page on a phone.
      {...{ phone: "top", phoneTitle: "Issueyard" }}
    >
      <a href="/d/calendar">Calendar</a>
    </ConnectSidebar>,
  );
  expect(
    container.querySelector("[data-connect-sidebar] > * > nav > a"),
  ).not.toBeNull();
  const row = container.querySelector("[data-connect-sidebar][data-phone]");
  if (!row) return;
  const names = row.querySelectorAll(
    ":scope > :not(:last-child) > button[aria-expanded]",
  );
  expect(names).toHaveLength(1);
  expect(names[0].getAttribute("aria-label")).toContain("Issueyard");
});
