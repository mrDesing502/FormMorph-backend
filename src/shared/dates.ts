/** Inicio del mes en UTC: desde aquí cuenta el cupo mensual de respuestas. */
export const monthStart = (now: Date): Date =>
  new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
