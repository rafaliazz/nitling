import assert from "node:assert/strict";
import { test } from "node:test";
import { goFrom } from "../fakeRepo.ts";

const files = {
  "src/shop.ts": `import { tax as vat } from "./money";
import type { Order } from "./money";
import { useMemo } from "react";
const total = 1;
export function sum(order: Order, total: number) {
  const { price } = order;
  if (price) { const price = 2; use(price); }
  // vat of the price of an Order
  return vat(order.price) + total;
}
export const all = (orders: Order[]) => orders.map((one) => one.price).concat(total);
const unknown = JSON.parse("");
unknown.price;
document.title;
type Box = Order;
async function load(): Promise<Order> { return fetch("/order").then((answer) => answer.json()); }
export const show = async (event: CustomEvent<Order>) => (await load()).price + event.detail.title;
const highest = Math.max(1, 2).title;
`,
  "src/money/index.ts": `export * from "./order";\nexport { rate as tax } from "./rate";\n`,
  "src/money/order.ts": `export type Order = { price: number; title: string };\n`,
  "src/money/rate.ts": `export function rate(price: number) { return price; }\n`,
};
const go = goFrom(files);

test("a name in TypeScript goes to the closest place that is visible", async () => {
  assert.equal(await go("src/shop.ts", "use("), "src/shop.ts:7");
  assert.equal(await go("src/shop.ts", "order.price) + "), "src/shop.ts:5");
  assert.equal(await go("src/shop.ts", ".concat("), "src/shop.ts:4");
});

test("imports are followed through files that pass a name on", async () => {
  assert.equal(await go("src/shop.ts", "return "), "src/money/rate.ts:1");
  assert.equal(await go("src/shop.ts", "type Box = "), "src/money/order.ts:1");
  assert.equal(await go("src/shop.ts", `from "./mon`), "src/money/index.ts:1");
});

test("a property is found through the type of what is before it", async () => {
  assert.equal(await go("src/shop.ts", "vat(order."), "src/money/order.ts:1");
  assert.equal(await go("src/shop.ts", "one."), "src/money/order.ts:1");
  assert.equal(await go("src/shop.ts", "(await load())."), "src/money/order.ts:1");
});

test("what isn't known is a list and what isn't in the repo is outside", async () => {
  assert.match(await go("src/shop.ts", "unknown."), /^some src\/money\/order\.ts:1/);
  assert.equal(await go("src/shop.ts", "import { use"), "outside react");
  assert.equal(await go("src/shop.ts", "document."), "outside the browser");
  assert.equal(await go("src/shop.ts", "event."), "outside the browser");
  assert.match(await go("src/shop.ts", "event.detail."), /^some src\/money\/order\.ts:1/);
  assert.equal(await go("src/shop.ts", "highest = Math."), "outside JavaScript");
  assert.equal(await go("src/shop.ts", "Math.max(1, 2)."), "outside JavaScript");
});

test("a file that was too large to read doesn't make a name outside the repo", async () => {
  const small = { "src/a.ts": "export const show = (page: any) => page.render();\n", "src/large.ts": "class Page { render() {} }\n" };
  assert.equal(await goFrom(small)("src/a.ts", "page."), "some src/large.ts:1");
  assert.equal(await goFrom(small, ["src/large.ts"])("src/a.ts", "page."), "nothing");
});

test("the definition itself gives its uses, not words in comments", async () => {
  const uses = await go("src/money/order.ts", "export type ");
  assert.equal(uses, "uses src/shop.ts:2 src/shop.ts:5 src/shop.ts:11 src/shop.ts:15 src/shop.ts:16 src/shop.ts:17");
  assert.equal(await go("src/shop.ts", "import { tax as "), "src/money/rate.ts:1");
  assert.match(await go("src/shop.ts", "const all = (orders: Order[]) => orders.map(("), /^uses src\/shop\.ts:11/);
});
