// Signals compared with the iverilog trace on every cycle (tests/model.test.ts): the VCD path
// under tb_conv_accel.dut, and how to read the same value from the model.
/* eslint-disable @typescript-eslint/no-explicit-any */
export type Check = [path: string, get: (st: any, g: any) => number | bigint]
/* eslint-enable @typescript-eslint/no-explicit-any */

/** Packs per-lane values into one Verilog vector (lane 0 in the low bits). */
export function vec(vals: ArrayLike<number>, width: number): bigint {
  let r = 0n
  for (let i = vals.length - 1; i >= 0; i--) r = (r << BigInt(width)) | BigInt(vals[i] >>> 0)
  return r
}
