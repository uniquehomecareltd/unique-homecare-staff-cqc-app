import crypto from "node:crypto";

export function createOneTimePin(): string {
  let pin = "";
  do {
    pin = String(crypto.randomInt(0, 1_000_000)).padStart(6, "0");
  } while (pin === "000000" || pin === "0000");
  return pin;
}
