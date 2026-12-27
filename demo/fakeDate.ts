// Pin "now" to Thu Feb 18 2027, 9:12 am, so relative labels in the screenshots are stable.
// ?day=19 picks another day that month: Weekly Studio plans the next week from Friday on.
const FIXED = new Date(2027, 1, Number(new URLSearchParams(location.search).get("day") ?? 18), 9, 12).getTime();
const Real = Date;
class FakeDate extends Real {
  constructor(...args: unknown[]) {
    if (args.length === 0) super(FIXED);
    else super(...(args as [number]));
  }
  static now() {
    return FIXED;
  }
}
globalThis.Date = FakeDate as DateConstructor;
