import { z } from "zod";

export const text = z.string().default("").catch("");
export const tableSearch = (sort: string, direction: "asc" | "desc" = "asc") => ({
  q: text,
  page: z.number().int().default(1).catch(1),
  sort: z.string().default(sort).catch(sort),
  direction: z.string().default(direction).catch(direction),
});
export const toDirection = (value: string): "asc" | "desc" => (value === "desc" ? "desc" : "asc");

/** Page metadata shared by every screen. */
export const pageHead = (title: string, description: string) => {
  const full = `${title} | Aurumi Entity Registry`;
  return {
    meta: [
      { title: full },
      { name: "description", content: description },
      { property: "og:title", content: full },
      { property: "og:description", content: description },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  };
};
