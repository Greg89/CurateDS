import { expect, test } from "@playwright/test";
import { signIn } from "./session";

const collections = [
  { name: "Sunday records", category: "Vinyl", color: "clay" },
  { name: "The reading room", category: "Books", color: "forest" },
  { name: "Postcards from the road", category: "Travel", color: "slate" },
  { name: "Kitchen keepsakes", category: "Ceramics", color: "forest" },
  { name: "Pocket cameras", category: "Photography", color: "slate" },
  { name: "Concert posters", category: "Music", color: "clay" },
];

for (const count of [1, 6]) {
  test(`choosing a collection from a shelf of ${count}`, async ({
    page,
    context,
    request,
    isMobile,
    baseURL,
  }, testInfo) => {
    await request.post("http://127.0.0.1:3102/scenario/empty");
    await signIn(context);
    for (const collection of collections.slice(0, count)) {
      const created = await context.request.post("/api/collections", {
        headers: { origin: baseURL! },
        data: collection,
      });
      await expect(created).toBeOK();
    }

    await page.goto("/collections");
    const cards = page.getByRole("list").getByRole("link");
    await expect(cards).toHaveCount(count);
    await page.screenshot({ path: testInfo.outputPath("collections.png") });
    await expect(
      page.getByRole("link", { name: "New collection" }),
    ).toBeInViewport({ ratio: 1 });
    const visibleCount = isMobile ? Math.min(count, 3) : count;
    for (let i = 0; i < visibleCount; i++) {
      await expect(cards.nth(i)).toBeInViewport({ ratio: 1 });
    }

    const records = page.getByRole("link", { name: /Sunday records/ });
    await records.focus();
    await records.press("Enter");
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(
      "Sunday records",
    );
  });
}

test("sign-in opens a sole collection and the picker stays available to create another", async ({
  page, context, request,
}) => {
  await request.post("http://127.0.0.1:3102/scenario/empty");
  await page.goto("/");
  const login = await page.getByRole("link", { name: /Step into your collections/ }).getAttribute("href");
  const returnTo = new URL(login!, page.url()).searchParams.get("returnTo")!;
  await signIn(context);
  await page.goto(returnTo);

  await expect(page).toHaveURL(/\/collections$/);
  await page.getByRole("link", { name: "Create your first collection" }).click();
  await page.getByLabel("Collection name").fill("Sunday records");
  await page.getByRole("button", { name: "Create collection" }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Sunday records");
  const firstOverview = page.url();

  await page.goto(returnTo);
  await expect(page).toHaveURL(firstOverview);
  await page.getByRole("link", { name: /Your collections/i }).click();
  await expect(page).toHaveURL(/\/collections$/);
  await page.reload();
  await expect(page.getByRole("list").getByRole("link")).toHaveCount(1);

  await page.getByRole("link", { name: "New collection" }).click();
  await page.getByLabel("Collection name").fill("The reading room");
  await page.getByRole("button", { name: "Create collection" }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("The reading room");

  await page.goto(returnTo);
  await expect(page).toHaveURL(/\/collections$/);
  const picker = page.getByRole("list");
  await expect(picker.getByRole("link")).toHaveCount(2);
  await picker.getByRole("link", { name: "Sunday records" }).click();
  await expect(page).toHaveURL(firstOverview);
});
