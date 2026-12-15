export const isRating = (value: unknown): value is number => typeof value === "number" && value > 0 && value <= 5;

export const parseRating = (value: unknown): number | undefined => {
  const rating = typeof value === "string" ? Number(value) : value;
  return isRating(rating) ? rating : undefined;
};
