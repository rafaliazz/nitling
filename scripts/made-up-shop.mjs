/** The made-up projects in the pictures of the documentation. Nothing here is real. */

const formStart = `import { useState } from "react";
import type { Address } from "./address.ts";
import { Field } from "./Field.tsx";

type Props = { save: (address: Address) => void };

export function AddressForm({ save }: Props) {
  const [address, setAddress] = useState<Address>({ street: "", postcode: "", city: "" });

  function change(part: Partial<Address>) {
    setAddress({ ...address, ...part });
  }

  return (
    <form onSubmit={() => save(address)}>
      <Field label="Street" value={address.street} change={(street) => change({ street })} />
      <Field label="Postcode" value={address.postcode} change={(postcode) => change({ postcode })} />
      <Field label="City" value={address.city} change={(city) => change({ city })} />
      <button>Continue</button>
    </form>
  );
}
`;

const formPrefilled = formStart
  .replace(
    'import type { Address } from "./address.ts";\nimport { Field } from "./Field.tsx";\n',
    'import { emptyAddress } from "./address.ts";\nimport type { Address } from "./address.ts";\nimport { Field } from "./Field.tsx";\nimport { lastAddress } from "./lastAddress.ts";\n',
  )
  .replace('useState<Address>({ street: "", postcode: "", city: "" })', "useState(() => lastAddress() ?? emptyAddress)");

const formWithReason = formPrefilled.replace(
  "    <form onSubmit={() => save(address)}>\n",
  `    <form onSubmit={() => save(address)}>
      {address !== emptyAddress && <p>This is the address of your last order.</p>}
`,
);

const formWithButton = formWithReason.replace(
  "{address !== emptyAddress && <p>This is the address of your last order.</p>}",
  `{address !== emptyAddress && (
        <p>
          This is the address of your last order.{" "}
          <button type="button" onClick={() => setAddress(emptyAddress)}>Use another address</button>
        </p>
      )}`,
);

const addressStart = `export type Address = { street: string; postcode: string; city: string };
`;

const lastAddress = `import type { Address } from "./address.ts";

const storageKey = "last address";

export function lastAddress(): Address | undefined {
  const stored = localStorage.getItem(storageKey);
  return stored ? JSON.parse(stored) : undefined;
}

export function rememberAddress(address: Address) {
  localStorage.setItem(storageKey, JSON.stringify(address));
}
`;

const lastAddressChecked = lastAddress
  .replace(
    "  return stored ? JSON.parse(stored) : undefined;\n",
    "  const address = stored ? JSON.parse(stored) : undefined;\n  return isComplete(address) ? address : undefined;\n",
  )
  .concat(`
function isComplete(address: Partial<Address> | undefined): boolean {
  return Boolean(address?.street && address.postcode && address.city);
}
`);

const lastAddressTest = `import { expect, test } from "vitest";
import { lastAddress, rememberAddress } from "./lastAddress.ts";

test("the address of the last order comes back", () => {
  const address = { street: "Mill Lane 4", postcode: "1012 AB", city: "Amsterdam" };
  rememberAddress(address);
  expect(lastAddress()).toEqual(address);
});
`;

const checkout = `import { AddressForm } from "./AddressForm.tsx";
import type { Address } from "./address.ts";
import { placeOrder } from "../orders/placeOrder.ts";

export function Checkout({ cart }: { cart: string }) {
  async function finish(address: Address) {
    await placeOrder(cart, address);
    location.assign("/thanks");
  }

  return <AddressForm save={finish} />;
}
`;

const checkoutRemembers = checkout
  .replace('import type { Address } from "./address.ts";\n', 'import type { Address } from "./address.ts";\nimport { rememberAddress } from "./lastAddress.ts";\n')
  .replace("    await placeOrder(cart, address);\n", "    await placeOrder(cart, address);\n    rememberAddress(address);\n");

const docs = `# Checkout

The checkout has two steps: the address and the payment.

## The address

A customer fills in a street, a postcode and a city.
`;

const docsPrefilled = `# Checkout

The checkout has two steps: the address and the payment.

## The address

A customer fills in a street, a postcode and a city. After the first order, the form starts with
the address of the last one.

| What is stored | What the form shows |
|---|---|
| A whole address | That address, and a button to use another one |
| An address that misses a part | An empty form |
| Nothing | An empty form |

The address stays in the browser of the customer. It is never sent to us before they order.
`;

const totalStart = `import type { Line } from "./line.ts";

export function total(lines: Line[], code: string): number {
  const net = lines.reduce((sum, line) => sum + line.price * line.amount, 0);
  const vat = lines.reduce((sum, line) => sum + line.price * line.amount * line.vat, 0);
  return Math.round((net + vat - discount(net, code)) * 100) / 100;
}

function discount(net: number, code: string): number {
  if (code === "WELCOME" && net >= 50) {
    return 10;
  }
  if (code === "SUMMER" && net >= 100) {
    return net * 0.15;
  }
  return 0;
}
`;

const discountStart = totalStart.slice(totalStart.indexOf("function discount"));
const totalMoved = `import { discount } from "./discount.ts";\n${totalStart.slice(0, totalStart.indexOf("\nfunction discount"))}`;
const discountMoved = `export ${discountStart.replace("net >= 100", "net >= 80")}`;

const totalRounded = totalMoved
  .replace("sum + line.price * line.amount * line.vat, 0", "sum + cents(line.price * line.amount * line.vat), 0")
  .replace("return Math.round((net + vat - discount(net, code)) * 100) / 100;", "return cents(net + vat - discount(net, code));")
  .concat(`
function cents(amount: number): number {
  return Math.round(amount * 100) / 100;
}
`);

const postcode = `const dutchPostcode = /^[1-9][0-9]{3} ?[A-Z]{2}$/i;

export function checkPostcode(text: string): string | undefined {
  if (dutchPostcode.test(text.trim())) return undefined;
  if (text === "") return "Fill in a postcode";
  return "This isn't a postcode";
}
`;

const postcodeWithExample = postcode.replace(
  `  if (dutchPostcode.test(text.trim())) return undefined;
  if (text === "") return "Fill in a postcode";
  return "This isn't a postcode";
`,
  `  const written = text.trim();
  if (written === "") return "Fill in your postcode, like 1012 AB";
  if (!dutchPostcode.test(written)) return \`"\${written}" isn't a postcode, like 1012 AB\`;
  return undefined;
`,
);

const formChecked = formWithButton
  .replace('import { lastAddress } from "./lastAddress.ts";\n', 'import { lastAddress } from "./lastAddress.ts";\nimport { checkPostcode } from "./postcode.ts";\n')
  .replace("<button>Continue</button>", "<button disabled={checkPostcode(address.postcode) !== undefined}>Continue</button>");

/** What is on `main` of every project. */
export const projects = {
  webshop: {
    "src/checkout/README.md": docs,
    "package.json": '{\n  "name": "webshop",\n  "private": true\n}\n',
    "src/cart/line.ts": "export type Line = { price: number; amount: number; vat: number };\n",
    "src/cart/total.ts": totalStart,
    "src/checkout/AddressForm.tsx": formStart,
    "src/checkout/Checkout.tsx": checkout,
    "src/checkout/Field.tsx": `type Props = { label: string; value: string; change: (value: string) => void };

export function Field({ label, value, change }: Props) {
  return (
    <label>
      {label}
      <input value={value} onChange={(event) => change(event.target.value)} />
    </label>
  );
}
`,
    "src/checkout/address.ts": addressStart,
    "src/orders/placeOrder.ts": `import type { Address } from "../checkout/address.ts";

export async function placeOrder(cart: string, address: Address): Promise<void> {
  await fetch("/orders", { method: "POST", body: JSON.stringify({ cart, address }) });
}
`,
  },
  "bakery/app": { "bread.py": 'BREADS = ["rye", "spelt", "white"]\n' },
  "museum/app": { "tickets.py": "PRICE = 15\n" },
};

/** The commits of an agent before you review: the time in minutes ago, the subject and the files. */
export const prefillBefore = [
  [128, "Give the empty address a name", { "src/checkout/address.ts": `${addressStart}\nexport const emptyAddress: Address = { street: "", postcode: "", city: "" };\n` }],
  [121, "Keep the last address in the browser", { "src/checkout/lastAddress.ts": lastAddress }],
  [114, "Remember the address after an order", { "src/checkout/Checkout.tsx": checkoutRemembers }],
  [103, "Start the form with the last address", { "src/checkout/AddressForm.tsx": formPrefilled }],
  [96, "Say where the address comes from", { "src/checkout/AddressForm.tsx": formWithReason }],
  [88, "Test that the address comes back", { "src/checkout/lastAddress.test.ts": lastAddressTest }],
];

/** Its commits after your comments. */
export const prefillAfter = [
  [31, "Skip a stored address that misses a part", { "src/checkout/lastAddress.ts": lastAddressChecked }],
  [26, "Add a button to use another address", { "src/checkout/AddressForm.tsx": formWithButton }],
  [22, "Describe the filled in address", { "src/checkout/README.md": docsPrefilled }],
];

/** The other branches: where they start, their title and their commits. */
export const otherBranches = [
  {
    project: "webshop",
    name: "feat/check-postcode",
    from: "feat/prefill-form",
    title: "Check the postcode",
    commits: [[17, "Check the postcode", { "src/checkout/postcode.ts": postcode, "src/checkout/AddressForm.tsx": formChecked }]],
  },
  {
    project: "webshop",
    name: "feat/better-mistakes",
    from: "feat/check-postcode",
    title: "Say what is wrong",
    commits: [[9, "Say what is wrong with a postcode", { "src/checkout/postcode.ts": postcodeWithExample }]],
  },
  {
    project: "webshop",
    name: "fix/vat-rounding",
    from: "main",
    title: "Round VAT per line",
    commits: [
      [64, "Give discounts their own file", { "src/cart/total.ts": totalMoved, "src/cart/discount.ts": discountMoved }],
      [52, "Round VAT per line", { "src/cart/total.ts": totalRounded }],
    ],
  },
  {
    project: "bakery/app",
    name: "feat/bread-of-the-day",
    from: "main",
    title: "Bread of the day",
    commits: [[205, "Bread of the day", { "today.py": "from datetime import date\n\nfrom bread import BREADS\n\n\ndef bread_of_the_day(day: date) -> str:\n    return BREADS[day.toordinal() % len(BREADS)]\n" }]],
  },
  {
    project: "museum/app",
    name: "feat/time-slots",
    from: "main",
    title: "Tickets for a time slot",
    commits: [[310, "Tickets for a time slot", { "slots.py": "from datetime import time\n\nSLOTS = [time(hour) for hour in range(10, 17)]\n" }]],
  },
];
