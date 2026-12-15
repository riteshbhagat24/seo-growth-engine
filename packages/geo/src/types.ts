/** A tracked brand or competitor. key is 'brand' or 'competitor:<id>'. */
export interface Entity {
  key: string;
  type: "brand" | "competitor";
  id: string | null;
  name: string;
  aliases: string[];
  domain: string | null;
}

export const brandKey = "brand";
export const competitorKey = (id: string) => `competitor:${id}`;
