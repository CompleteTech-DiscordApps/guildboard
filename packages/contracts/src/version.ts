// Compare the decimal point with the last nonzero digit before JSON.parse rounds.
// Even an overflowing exponent only shifts the point beyond the bounded token.
export function classifyVersion(token: string): "v1" | "unsupported" | "invalid" {
  const parts = /^(-?)(\d+)(?:\.(\d+))?(?:[eE]([+-]?\d+))?$/.exec(token);
  if (!parts) return "invalid";
  const [, sign, whole, fraction = "", exponent = "0"] = parts;
  const digits = (whole + fraction).replace(/^0+/, "");
  if (!digits) return "unsupported"; // Zero at any exponent.
  let end = digits.length;
  while (digits[end - 1] === "0") end--;
  const point = digits.length - fraction.length + Number(exponent);
  if (point < end) return "invalid";
  return !sign && point === 1 && digits[0] === "1" ? "v1" : "unsupported";
}
