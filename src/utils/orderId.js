export function orderNumber(date = new Date(), sequence = 1) {
  const day = date.toISOString().slice(0, 10).replaceAll("-", "");
  return `SE-${day}-${String(sequence).padStart(4, "0")}`;
}
