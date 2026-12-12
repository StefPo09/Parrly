import { expect, test } from "@playwright/test";

test("mobile group flow queues offline checklist changes and supports keyboard dialogs", async ({
  page,
  context,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });

  const members: {
    id: string;
    display_name: string;
    claimed: boolean;
    joined_via: "manual";
    access_enabled: boolean;
  }[] = [];
  const checklistItems: {
    id: string;
    title: string;
    category: "documents";
    assignee_id: string | null;
    assignee_name: string | null;
    completed: boolean;
    version: number;
    created_at: string;
  }[] = [];
  const group = () => ({
    id: "browser-group",
    name: "Mobile trip",
    base_currency: "USD",
    accent_color: "forest" as const,
    archived: false,
    share_token: "invite-token",
    access_level: "owner" as const,
    access_token: null,
    members: [...members],
    checklist_items: [...checklistItems],
    notes: [],
    transactions: [],
    balances: members.map((member) => ({ member_id: member.id, balance_minor: 0 })),
    suggested_settlements: [],
    total_spent_minor: 0,
  });
  let syncAuthorization = "";

  await page.route("**/api/**", async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    if (path === "/api/groups" && request.method() === "POST") {
      await route.fulfill({
        status: 201,
        json: { ...group(), access_token: "owner-access-key" },
      });
      return;
    }
    if (path === "/api/groups/browser-group" && request.method() === "GET") {
      await route.fulfill({ json: group() });
      return;
    }
    if (path === "/api/groups/browser-group/members" && request.method() === "POST") {
      const body = request.postDataJSON() as { display_name: string };
      const member = {
        id: `member-${members.length + 1}`,
        display_name: body.display_name,
        claimed: false,
        joined_via: "manual" as const,
        access_enabled: false,
      };
      members.push(member);
      await route.fulfill({ status: 201, json: member });
      return;
    }
    if (path === "/api/groups/browser-group/checklist-items" && request.method() === "POST") {
      syncAuthorization = request.headers().authorization ?? "";
      const body = request.postDataJSON() as { title: string; client_id: string };
      const item = {
        id: body.client_id,
        title: body.title,
        category: "documents" as const,
        assignee_id: null,
        assignee_name: null,
        completed: false,
        version: 1,
        created_at: new Date().toISOString(),
      };
      checklistItems.push(item);
      await route.fulfill({ status: 201, json: item });
      return;
    }
    await route.fulfill({ status: 404, json: { detail: "Not found" } });
  });

  const response = await page.goto("/");
  expect(response?.headers()["x-frame-options"]).toBe("DENY");
  await page.getByLabel("Group name").fill("Mobile trip");
  await page.getByRole("button", { name: "Create your group" }).click();
  await expect(page.getByRole("heading", { name: "Mobile trip" })).toBeVisible();
  const documentWidth = await page.evaluate(() => ({
    viewport: document.documentElement.clientWidth,
    content: document.documentElement.scrollWidth,
  }));
  expect(documentWidth.content).toBeLessThanOrEqual(documentWidth.viewport);
  await page.getByRole("button", { name: "logistics" }).click();

  for (const name of ["Alex", "Sam"]) {
    await page.getByLabel("Add a member").fill(name);
    await page.getByRole("button", { name: "Add member" }).click();
    await expect(page.getByRole("listitem").getByText(name, { exact: true })).toBeVisible();
  }

  await context.setOffline(true);
  await page.getByLabel("Add an item").fill("Print tickets");
  await page.getByRole("button", { name: "Add to list" }).click();
  await expect(page.getByRole("status")).toContainText("1 change");
  await expect(page.getByText("Print tickets")).toBeVisible();

  await context.setOffline(false);
  await expect(page.getByRole("status")).toHaveCount(0);
  await expect(page.getByText("Print tickets")).toBeVisible();
  expect(syncAuthorization).toBe("Bearer owner-access-key");

  await page.getByRole("button", { name: "balances" }).click();
  await page.getByRole("button", { name: "Record a payment" }).click();
  const settlementDialog = page.getByRole("dialog", { name: "Record a payment" });
  await expect(settlementDialog).toBeVisible();
  await expect(page.getByLabel("Amount · USD")).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(settlementDialog).toHaveCount(0);

  await page.getByRole("button", { name: "expenses" }).click();
  await page.getByRole("button", { name: "+ Add expense" }).click();
  const expenseDialog = page.getByRole("dialog", { name: "Add to the group" });
  await expect(expenseDialog).toBeVisible();
  await expect(page.getByLabel("Total · USD")).toBeFocused();
  await expenseDialog.getByRole("button").last().focus();
  await page.keyboard.press("Tab");
  await expect(expenseDialog.getByRole("button", { name: "Close expense form" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(expenseDialog).toHaveCount(0);
});
