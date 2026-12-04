import { test, expect, type Page } from "@playwright/test";

// The rest of the suite blocks service workers (see playwright.config.ts) so
// page.route() mocks are not shadowed. This file is the one place that needs
// the real worker: it is what makes the app usable without a connection.
test.use({ serviceWorkers: "allow" });

/**
 * Visit the calculator once, online, and wait until the service worker has
 * finished installing and controls the page — the state a renter's phone is in
 * after a single visit.
 */
async function visitOnceOnline(page: Page) {
  await page.goto("/");
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
    if (!navigator.serviceWorker.controller) {
      await new Promise<void>((resolve) =>
        navigator.serviceWorker.addEventListener("controllerchange", () => resolve(), { once: true })
      );
    }
  });
}

/** Collect uncaught page errors — an unhydrated page throws rather than fails a locator. */
function trackPageErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  return errors;
}

test.describe("offline", () => {
  test("the calculator loads and calculates after a single online visit", async ({ page, context }) => {
    await visitOnceOnline(page);
    const errors = trackPageErrors(page);

    await context.setOffline(true);
    await page.goto("/");

    await expect(
      page.getByRole("heading", { name: "Moving Truck Fuel Return Calculator" })
    ).toBeVisible();

    // Interactivity proves the JavaScript came from the cache too, not just the HTML.
    await page.getByRole("radio", { name: "10 ft Truck" }).click();
    await expect(page.locator("[data-result='true']")).toBeVisible();
    expect(errors).toEqual([]);
  });

  test("a shared link opens offline with its state", async ({ page, context }) => {
    await visitOnceOnline(page);

    await context.setOffline(true);
    await page.goto("/?truck=uhaul-10ft&pickup=1&current=0.25&dist=20");

    await expect(page.getByRole("radio", { name: "10 ft Truck" })).toHaveAttribute("aria-checked", "true");
    await expect(page.locator("[data-result='true']")).toBeVisible();
  });

  test("a page never visited falls back to a working offline page", async ({ page, context }) => {
    await visitOnceOnline(page);
    const errors = trackPageErrors(page);

    await context.setOffline(true);
    await page.goto("/privacy");

    await expect(page.getByText("You're offline")).toBeVisible();
    await expect(page.getByRole("button", { name: "Try again" })).toBeVisible();
    // The offline page must hydrate, not crash, with no network to fetch its scripts.
    await expect(page.getByText(/application error/i)).toHaveCount(0);
    expect(errors).toEqual([]);

    // It must offer a way back to the calculator, which does work offline.
    await page.getByRole("link", { name: /calculator/i }).click();
    await expect(
      page.getByRole("heading", { name: "Moving Truck Fuel Return Calculator" })
    ).toBeVisible();
  });

  test("a page visited online is served from the cache when offline", async ({ page, context }) => {
    await visitOnceOnline(page);
    await page.goto("/truck-specs");
    await expect(page.getByRole("main")).toBeVisible();

    await context.setOffline(true);
    await page.goto("/truck-specs");

    await expect(page.getByText("You're offline")).toHaveCount(0);
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  });
});
