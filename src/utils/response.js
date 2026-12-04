export function sendSuccess(
  res,
  data,
  message = "Success",
  status = 200,
  meta,
) {
  return res
    .status(status)
    .json({ success: true, message, data, ...(meta ? { meta } : {}) });
}
