// How a wire value is written: 1 bit as 0/1, small buses in decimal, wide ones in hex.
export function fmtVal(v: number | ArrayLike<number>, width: number): string {
  if (typeof v !== 'number') {
    const n = v.length
    const each = Math.round(width / n)
    return '[' + Array.from({ length: n }, (_, i) => fmtVal(v[i], each)).join(', ') + ']'
  }
  if (width === 1) return v ? '1' : '0'
  if (width <= 12) return String(v >>> 0)
  return '0x' + (v >>> 0).toString(16).padStart(Math.ceil(width / 4), '0')
}

export const hex = (v: number, digits = 8) => (v >>> 0).toString(16).padStart(digits, '0')

/** 1234567 -> "1,234,567" (much faster than toLocaleString, which is called ~100 times a frame) */
export const num = (v: number) => {
  const s = String(v)
  return s.length <= 3 ? s : s.replace(/\B(?=(\d{3})+(?!\d))/g, ',')
}
