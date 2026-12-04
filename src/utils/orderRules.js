export function canTransitionOrder(from, to) {
  const transitions = {
    placed: ["confirmed"],
    confirmed: ["packed"],
    packed: ["shipped"],
    shipped: ["delivered"],
    delivered: [],
    cancelled: [],
  };
  return transitions[from]?.includes(to) ?? false;
}

export function stockAfterReservation(current, quantity) {
  if (
    !Number.isInteger(current) ||
    !Number.isInteger(quantity) ||
    quantity <= 0 ||
    current < quantity
  )
    return null;
  return current - quantity;
}

export function stockAfterRestoration(current, quantity) {
  if (
    !Number.isInteger(current) ||
    !Number.isInteger(quantity) ||
    current < 0 ||
    quantity <= 0
  ) {
    throw new RangeError(
      "Stock and restoration quantity must be valid non-negative integers",
    );
  }
  return current + quantity;
}

export function paymentMatches(validation, payment, order) {
  const cents = (value) =>
    Number.isFinite(Number(value)) ? Math.round(Number(value) * 100) : NaN;
  return (
    validation.tran_id === payment.tran_id &&
    String(validation.currency).toUpperCase() ===
      String(payment.currency).toUpperCase() &&
    cents(validation.amount) === cents(payment.amount) &&
    cents(payment.amount) === cents(order.total)
  );
}
