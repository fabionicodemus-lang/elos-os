export type CalendarMode = "exceptions" | "weekly" | "unavailable";

// As bases anteriores ao calendário de exceções têm apenas a jornada semanal.
// Erros de permissão, rede ou paginação não permitem presumir que não há feriados.
export function calendarMode(error: { code?: string; message: string } | null, rows: number): CalendarMode {
  if (!error) return "exceptions";
  if (rows === 0 && (error.code === "PGRST205" || error.code === "42P01") &&
      /\bengineering_schedule_calendar_exceptions\b/.test(error.message)) return "weekly";
  return "unavailable";
}
