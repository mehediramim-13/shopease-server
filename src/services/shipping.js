import { SHIPPING_FEES } from "../config/constants.js";
import { calculateShippingFee } from "../utils/shippingFee.js";

export function shippingFeeForDistrict(district) {
  return calculateShippingFee(district, SHIPPING_FEES);
}
