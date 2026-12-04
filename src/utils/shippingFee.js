export function calculateShippingFee(
  district,
  fees = { insideDhaka: 80, outsideDhaka: 120 },
) {
  const normalized = String(district ?? "")
    .trim()
    .toLowerCase()
    .replace(/[.,]/g, "")
    .replace(/\s+/g, " ");
  const insideDhaka = [
    "dhaka",
    "dacca",
    "ঢাকা",
    "dhaka district",
    "dhaka city",
    "dhaka city corporation",
    "dhaka north",
    "dhaka south",
    "dhaka north city corporation",
    "dhaka south city corporation",
    "dhaka sadar",
  ].includes(normalized);
  return insideDhaka ? fees.insideDhaka : fees.outsideDhaka;
}
