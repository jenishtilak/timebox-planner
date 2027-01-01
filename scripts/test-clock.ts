
const RealDate = Date
let fixed = new RealDate('2026-12-20T06:00:00').getTime()

export function setTestClock(value: string | Date): void {
  fixed = new RealDate(value as string).getTime()
}

class TestDate extends RealDate {
  constructor(...args: any[]) {
    if (args.length === 0) super(fixed)
    else if (args.length === 1) super(args[0])
    else super(args[0], args[1], args[2] ?? 1, args[3] ?? 0, args[4] ?? 0, args[5] ?? 0, args[6] ?? 0)
  }
  static now(): number {
    return fixed
  }
}
globalThis.Date = TestDate as DateConstructor
