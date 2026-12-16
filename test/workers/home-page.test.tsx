/** The home page's markup: the "who runs this" line under the request-access form. */
import { renderToString } from "react-dom/server";
import { createRoutesStub } from "react-router";
import { describe, expect, it } from "vitest";

import { WHO_RUNS_THIS_URL } from "~/components/who-runs-this";
import Home from "~/routes/home";

function renderHome() {
  const loaderData = { source: "none", turnstileSiteKey: null, indexable: false };
  const Stub = createRoutesStub([
    { id: "home", path: "/", Component: Home as never, HydrateFallback: () => null, loader: () => loaderData },
  ]);
  return renderToString(<Stub hydrationData={{ loaderData: { home: loaderData } }} />);
}

describe("home page", () => {
  it("says who runs it under the request-access form, with a link to the lab's page", () => {
    const html = renderHome();
    expect(html).toContain("Autoshed is run by Zach Gebhardt, a developer in Columbus, Ohio.");
    expect(html).toMatch(new RegExp(`<a [^>]*href="${WHO_RUNS_THIS_URL}"[^>]*>Who runs this</a>`));
    expect(html.indexOf("Who runs this")).toBeGreaterThan(html.indexOf('type="submit"'));
    expect(html.indexOf("Who runs this")).toBeLessThan(html.indexOf('id="privacy"'));
  });
});
