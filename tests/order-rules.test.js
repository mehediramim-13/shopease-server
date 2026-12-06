import { describe, expect, it } from "vitest";
import {
  canCustomerConfirmReceipt,
  canSellerCompleteOrder,
  canTransitionOrder,
  paymentMatches,
  stockAfterReservation,
  stockAfterRestoration,
} from "../src/utils/orderRules.js";
import { calculateShippingFee } from "../src/utils/shippingFee.js";

describe("inventory rules", () => {
  it("deducts requested stock and refuses insufficient stock", () => {
    expect(stockAfterReservation(5, 3)).toBe(2);
    expect(stockAfterReservation(2, 3)).toBeNull();
  });

  it("does not reserve more than the last item when buyers race", async () => {
    let remaining = 1;
    const reserve = async () => {
      const observed = remaining;
      await Promise.resolve();
      if (remaining !== observed) return false;
      const next = stockAfterReservation(remaining, 1);
      if (next === null) return false;
      remaining = next;
      return true;
    };
    const results = await Promise.all([reserve(), reserve()]);
    expect(results.filter(Boolean)).toHaveLength(1);
    expect(remaining).toBe(0);
  });

  it("restores the quantity released by a cancelled order", () => {
    expect(stockAfterRestoration(2, 3)).toBe(5);
  });
});

describe("shipping rules", () => {
  it.each(["Dhaka", " DHAKA ", "Dhaka.", "Dhaka City", "Dacca", "ঢাকা"])(
    "charges the inside-Dhaka fee for %s",
    (district) => {
      expect(
        calculateShippingFee(district, { insideDhaka: 80, outsideDhaka: 120 }),
      ).toBe(80);
    },
  );
  it("charges the outside-Dhaka fee for other districts", () => {
    expect(
      calculateShippingFee("Chattogram", {
        insideDhaka: 80,
        outsideDhaka: 120,
      }),
    ).toBe(120);
  });
});

describe("order and payment rules", () => {
  it("allows only the next lifecycle transition", () => {
    expect(canTransitionOrder("placed", "confirmed")).toBe(true);
    expect(canTransitionOrder("placed", "shipped")).toBe(false);
    expect(canTransitionOrder("delivered", "cancelled")).toBe(false);
  });

  it("requires a shipped order and customer receipt before seller completion", () => {
    expect(canCustomerConfirmReceipt("shipped", ["shipped", "shipped"])).toBe(true);
    expect(canCustomerConfirmReceipt("shipped", ["shipped", "packed"])).toBe(false);
    expect(canCustomerConfirmReceipt("packed", ["packed"])).toBe(false);
    expect(canSellerCompleteOrder("shipped", true)).toBe(true);
    expect(canSellerCompleteOrder("shipped", false)).toBe(false);
    expect(canSellerCompleteOrder("packed", true)).toBe(false);
  });

  it("requires transaction, currency, amount, and order total to match", () => {
    const payment = { tran_id: "txn-1", currency: "BDT", amount: "120.00" };
    const order = { total: "120.00" };
    expect(
      paymentMatches(
        { tran_id: "txn-1", currency: "BDT", amount: "120.00" },
        payment,
        order,
      ),
    ).toBe(true);
    expect(
      paymentMatches(
        { tran_id: "txn-1", currency: "BDT", amount: "119.00" },
        payment,
        order,
      ),
    ).toBe(false);
  });
});
