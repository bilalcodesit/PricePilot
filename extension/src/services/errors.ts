export const messageOf = (e: unknown, fallback: string) => (e instanceof Error && e.message ? e.message : fallback);
