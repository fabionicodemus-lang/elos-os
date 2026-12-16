const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
export const validId = (value) => typeof value === "string" && uuid.test(value);
export const validNumber = (value) => typeof value === "string" && /^[1-9]\d{0,18}$/.test(value)
  && BigInt(value) <= BigInt("9223372036854775807");

export function pilotScope(env = process.env) {
  const { ATTENDANCE_COMPANY: c, ATTENDANCE_PROJECT: p, ATTENDANCE_DEVICE: d } = env;
  if (env.VERCEL_ENV === "production" || env.ATTENDANCE_PILOT !== "enabled" ||
      ![c,p,d].every(validId)) return null;
  return { c,p,d };
}
