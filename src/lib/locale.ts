// Idiomas del sitio. Las redirecciones de idioma y dominio y las rutas
// traducidas están en next.config.ts (sin proxy: no se ejecuta código por
// petición)
export const locales = ["en", "es"] as const;
export type Locale = (typeof locales)[number];
export const defaultLocale: Locale = "es";
